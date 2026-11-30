import { createHmac } from "node:crypto";

import { z } from "zod";

import type { IncomingResult, IncomingTransaction, PaymentProvider } from "./types";

// Binance Pay trade history: GET /sapi/v1/pay/transactions (signed, USER_DATA).
// Written from Binance's documentation and official connector:
//   https://developers.binance.com/docs/pay/rest-api
//   https://github.com/binance/binance-connector-js
//
// NOT YET TESTED AGAINST THE LIVE API. See docs/PAYMENTS.md before switching
// verification to "automatic".

export const BINANCE_API_URL = "https://api.binance.com";
export const HISTORY_PATH = "/sapi/v1/pay/transactions";

/** The most the endpoint returns, and the longest period it accepts. */
const PAGE_LIMIT = 100;
const MAX_WINDOW_MS = 89 * 24 * 60 * 60 * 1000;
/** Each call is expensive (weight 3000), so one check makes only a few. */
const MAX_REQUESTS = 7;
const TIMEOUT_MS = 10_000;

/** Order types in which money moves from a payer to this account. */
const INCOMING_TYPES = new Set(["PAY", "C2C"]);

export type BinanceCredentials = { apiKey: string; apiSecret: string; baseUrl?: string };

type Options = BinanceCredentials & {
  fetch?: typeof fetch;
  now?: () => number;
};

export function signQuery(query: string, apiSecret: string): string {
  return createHmac("sha256", apiSecret).update(query).digest("hex");
}

const responseSchema = z.object({
  code: z.string().optional(),
  success: z.boolean().optional(),
  data: z.array(z.unknown()),
});

const identifier = z.union([z.string(), z.number().int().safe()]).transform(String);

const entrySchema = z.object({
  orderType: z.string(),
  transactionId: z.string().regex(/^[A-Za-z0-9._:-]{4,128}$/),
  transactionTime: z.number().int().positive(),
  // Positive is income. At most the eight decimals Binance documents.
  amount: z.string().regex(/^\d{1,16}(\.\d{1,8})?$/),
  currency: z.string().regex(/^[A-Z0-9]{2,12}$/),
  receiverInfo: z.object({ binanceId: identifier.pipe(z.string().regex(/^\d{3,20}$/)) }),
  payerInfo: z.object({ name: z.string().optional() }).nullish(),
});

/** Spending, refunds and other types are not payments to us. */
function looksIncoming(entry: unknown): boolean {
  const { orderType, amount } = (entry ?? {}) as { orderType?: unknown; amount?: unknown };
  return (
    typeof orderType === "string" &&
    INCOMING_TYPES.has(orderType) &&
    !String(amount ?? "").startsWith("-")
  );
}

function toTransaction(entry: unknown): IncomingTransaction | null {
  const parsed = entrySchema.safeParse(entry);
  if (!parsed.success || Number(parsed.data.amount) <= 0) return null;
  const { transactionId, currency, amount, receiverInfo, transactionTime, payerInfo } =
    parsed.data;
  return {
    transactionId,
    currency,
    amount,
    receiver: receiverInfo.binanceId,
    paidAt: new Date(transactionTime),
    payerName: payerInfo?.name?.slice(0, 200) || null,
  };
}

type Page = { ok: true; entries: unknown[] } | Extract<IncomingResult, { ok: false }>;

const failure = (
  reason: Extract<IncomingResult, { ok: false }>["reason"],
  message: string,
  retryAfterSeconds?: number,
): Extract<IncomingResult, { ok: false }> => ({
  ok: false,
  reason,
  message,
  retryAfterSeconds,
});

function retryAfter(response: Response, fallback: number): number {
  const seconds = Number(response.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 86_400) : fallback;
}

export function createBinancePayProvider(options: Options): PaymentProvider {
  const send = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const baseUrl = options.baseUrl ?? BINANCE_API_URL;

  async function page(from: number, to: number): Promise<Page> {
    const params = {
      startTime: from,
      endTime: to,
      limit: PAGE_LIMIT,
      recvWindow: 10_000,
      timestamp: now(),
    };
    const query = Object.entries(params)
      .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
      .join("&");
    const url = `${baseUrl}${HISTORY_PATH}?${query}&signature=${signQuery(query, options.apiSecret)}`;

    let response: Response;
    let body: unknown;
    try {
      response = await send(url, {
        headers: { "X-MBX-APIKEY": options.apiKey },
        // The key must never follow a redirect to another address.
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      body = await response.json().catch(() => null);
    } catch {
      // The error text can contain the signed address, so it is not passed on.
      return failure("unavailable", "Binance could not be reached.");
    }

    // 418 is a temporary ban for ignoring 429.
    if (response.status === 429 || response.status === 418) {
      return failure(
        "rate_limited",
        `Binance is limiting requests (HTTP ${response.status}).`,
        retryAfter(response, response.status === 418 ? 3600 : 120),
      );
    }
    const code = (body as { code?: unknown } | null)?.code;
    const detail = `HTTP ${response.status}${
      typeof code === "number" || typeof code === "string" ? `, code ${String(code).slice(0, 12)}` : ""
    }`;
    if (response.status === 401 || response.status === 403) {
      return failure(
        "unauthorized",
        `Binance refused the API key (${detail}). Check the key, its permissions and its IP restriction.`,
        300,
      );
    }
    if (response.status >= 500) {
      return failure("unavailable", `Binance returned an error (${detail}).`);
    }
    if (!response.ok) {
      return failure("invalid_response", `Binance rejected the request (${detail}).`, 120);
    }
    const parsed = responseSchema.safeParse(body);
    if (
      !parsed.success ||
      parsed.data.success === false ||
      (parsed.data.code !== undefined && parsed.data.code !== "000000")
    ) {
      return failure("invalid_response", `Binance sent an unexpected reply (${detail}).`, 120);
    }
    return { ok: true, entries: parsed.data.data };
  }

  return {
    id: "binance_pay",
    async listIncoming({ from, to }) {
      const end = to.getTime();
      const start = Math.max(from.getTime(), end - MAX_WINDOW_MS);
      const found = new Map<string, IncomingTransaction>();
      let skipped = 0;
      let complete = start === from.getTime();

      // The order of results is not documented, so a full page is handled by
      // reading each half of its period again, newest half first.
      const periods: [number, number][] = [[start, end]];
      for (let requests = 0; periods.length > 0; requests += 1) {
        if (requests === MAX_REQUESTS) {
          complete = false;
          break;
        }
        const [low, high] = periods.shift()!;
        const result = await page(low, high);
        if (!result.ok) {
          // Keep what was already read; the next check asks again.
          if (requests === 0) return result;
          complete = false;
          break;
        }
        for (const entry of result.entries) {
          if (!looksIncoming(entry)) continue;
          const transaction = toTransaction(entry);
          if (!transaction) skipped += 1;
          else found.set(transaction.transactionId, transaction);
        }
        if (result.entries.length >= PAGE_LIMIT) {
          if (high - low < 2) {
            complete = false;
          } else {
            const middle = Math.floor((low + high) / 2);
            periods.push([middle + 1, high], [low, middle]);
          }
        }
      }
      return { ok: true, transactions: [...found.values()], complete, skipped };
    },
  };
}
