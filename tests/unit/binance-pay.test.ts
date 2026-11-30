import { createHmac } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import {
  createBinancePayProvider,
  HISTORY_PATH,
  signQuery,
} from "@/features/payments/providers/binance-pay";

// The adapter is tested against replies shaped like Binance's documentation.
// This does not show that the live API behaves this way.

const KEY = "fixture-api-key";
const SECRET = "fixture-api-secret";
const NOW = Date.UTC(2026, 10, 29, 9, 0, 0);
const HOUR = 3_600_000;
const window = { from: new Date(NOW - HOUR), to: new Date(NOW) };

const entry = (id: string, change: Record<string, unknown> = {}) => ({
  orderType: "C2C",
  transactionId: id,
  transactionTime: NOW - 60_000,
  amount: "2.32000000",
  currency: "USDT",
  receiverInfo: { binanceId: 123456789 },
  payerInfo: { name: "Fixture Payer" },
  ...change,
});

const reply = (data: unknown[], init: ResponseInit = {}) =>
  new Response(JSON.stringify({ code: "000000", success: true, data }), init);

function provider(send: typeof fetch) {
  return createBinancePayProvider({
    apiKey: KEY,
    apiSecret: SECRET,
    fetch: send,
    now: () => NOW,
  });
}

const sender = (respond: (url: URL, call: number) => Response) => {
  let calls = 0;
  return vi.fn(async (input: string | URL | Request) =>
    respond(new URL(String(input)), (calls += 1)),
  );
};

describe("Binance Pay requests", () => {
  it("signs the exact query it sends and keeps the secret out of it", async () => {
    const send = sender(() => reply([]));
    await provider(send).listIncoming(window);

    const [input, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    const url = new URL(input);
    expect(url.origin + url.pathname).toBe(`https://api.binance.com${HISTORY_PATH}`);
    const [query, signature] = url.search.slice(1).split("&signature=");
    expect(signature).toBe(createHmac("sha256", SECRET).update(query!).digest("hex"));
    expect(signature).toBe(signQuery(query!, SECRET));
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      startTime: String(window.from.getTime()),
      endTime: String(NOW),
      limit: "100",
      timestamp: String(NOW),
    });
    expect(input).not.toContain(SECRET);
    expect(init.headers).toEqual({ "X-MBX-APIKEY": KEY });
    // A redirect must not carry the key elsewhere.
    expect(init.redirect).toBe("error");
  });

  it("reports only money received, with exact amounts", async () => {
    const send = sender(() =>
      reply([
        entry("M_P_0001"),
        entry("M_P_0002", { orderType: "PAY", amount: "0.10000001", payerInfo: null }),
        entry("M_P_0003", { amount: "-2.32" }),
        entry("M_P_0004", { orderType: "PAY_REFUND" }),
        entry("M_P_0005", { orderType: "PAYOUT" }),
        entry("M_P_0006", { amount: "0" }),
      ]),
    );
    const result = await provider(send).listIncoming(window);
    expect(result).toMatchObject({ ok: true, complete: true, skipped: 1 });
    expect(result.ok && result.transactions).toEqual([
      {
        transactionId: "M_P_0001",
        currency: "USDT",
        amount: "2.32000000",
        receiver: "123456789",
        paidAt: new Date(NOW - 60_000),
        payerName: "Fixture Payer",
      },
      expect.objectContaining({ transactionId: "M_P_0002", amount: "0.10000001", payerName: null }),
    ]);
  });

  it.each([
    ["no receiver", { receiverInfo: undefined }],
    ["a receiver without an account number", { receiverInfo: { name: "Fixture" } }],
    ["a number as the amount", { amount: 2.32 }],
    ["more decimals than the database keeps", { amount: "2.320000001" }],
    ["no time", { transactionTime: undefined }],
    ["an unusable id", { transactionId: "has a space" }],
  ])("ignores an entry with %s", async (_, change) => {
    const result = await provider(sender(() => reply([entry("M_P_0001", change)]))).listIncoming(
      window,
    );
    expect(result).toMatchObject({ ok: true, transactions: [], skipped: 1 });
  });

  it("never asks for more than the longest period allowed", async () => {
    const send = sender(() => reply([]));
    const result = await provider(send).listIncoming({
      from: new Date(NOW - 200 * 24 * HOUR),
      to: new Date(NOW),
    });
    const url = new URL(String(send.mock.calls[0]![0]));
    expect(NOW - Number(url.searchParams.get("startTime"))).toBe(89 * 24 * HOUR);
    expect(result).toMatchObject({ ok: true, complete: false });
  });

  it("reads a full page again in halves and removes repeats", async () => {
    const full = Array.from({ length: 100 }, (_, i) => entry(`M_P_FULL_${i}`));
    const send = sender((_, call) =>
      reply(call === 1 ? full : [entry("M_P_FULL_0"), entry(`M_P_HALF_${call}`)]),
    );
    const result = await provider(send).listIncoming(window);
    expect(send).toHaveBeenCalledTimes(3);
    const periods = send.mock.calls.map((args) => {
      const url = new URL(String(args[0]));
      return [Number(url.searchParams.get("startTime")), Number(url.searchParams.get("endTime"))];
    });
    const [whole, newer, older] = periods as [number, number][];
    // The halves cover the whole period with no gap, newest first.
    expect(older![0]).toBe(whole![0]);
    expect(newer![1]).toBe(whole![1]);
    expect(newer![0]).toBe(older![1] + 1);
    expect(result).toMatchObject({ ok: true, complete: true });
    expect(result.ok && result.transactions).toHaveLength(102);
  });

  it("stops after a few requests and says the history is incomplete", async () => {
    const send = sender((_, call) =>
      reply(Array.from({ length: 100 }, (__, i) => entry(`M_P_${call}_${i}`))),
    );
    const result = await provider(send).listIncoming(window);
    expect(send).toHaveBeenCalledTimes(7);
    expect(result).toMatchObject({ ok: true, complete: false });
  });

  it("keeps what it read when a later request fails", async () => {
    const send = sender((_, call) =>
      call === 1
        ? reply(Array.from({ length: 100 }, (__, i) => entry(`M_P_FULL_${i}`)))
        : new Response("", { status: 500 }),
    );
    const result = await provider(send).listIncoming(window);
    expect(result).toMatchObject({ ok: true, complete: false });
    expect(result.ok && result.transactions).toHaveLength(100);
  });
});

describe("Binance Pay failures", () => {
  it.each([
    [429, { "retry-after": "30" }, "rate_limited", 30],
    [418, {}, "rate_limited", 3600],
    [401, {}, "unauthorized", 300],
    [403, {}, "unauthorized", 300],
    [500, {}, "unavailable", undefined],
    [400, {}, "invalid_response", 120],
  ] as const)("maps HTTP %i to a safe failure", async (status, headers, reason, wait) => {
    const send = sender(
      () =>
        new Response(JSON.stringify({ code: -2015, msg: `${KEY} ${SECRET}` }), {
          status,
          headers,
        }),
    );
    const result = await provider(send).listIncoming(window);
    expect(result).toMatchObject({ ok: false, reason });
    expect(!result.ok && result.retryAfterSeconds).toBe(wait);
    expect(JSON.stringify(result)).not.toMatch(/fixture-api/);
  });

  it.each([
    ["an error code", JSON.stringify({ code: "100001", success: false, data: [] })],
    ["success false", JSON.stringify({ success: false, data: [] })],
    ["no list", JSON.stringify({ code: "000000" })],
    ["a web page", "<html></html>"],
  ])("rejects a 200 reply with %s", async (_, body) => {
    const result = await provider(sender(() => new Response(body))).listIncoming(window);
    expect(result).toMatchObject({ ok: false, reason: "invalid_response" });
  });

  it("never passes on a network error, which can contain the signed address", async () => {
    const send = vi.fn(async (input: string | URL | Request) => {
      throw new Error(`failed to fetch ${String(input)}`);
    });
    const result = await provider(send).listIncoming(window);
    expect(result).toEqual({
      ok: false,
      reason: "unavailable",
      message: "Binance could not be reached.",
      retryAfterSeconds: undefined,
    });
  });
});
