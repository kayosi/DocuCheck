import type { EmailConfig, TelegramConfig } from "./config";

// Written from the providers' public documentation. NOT TESTED against the live
// services: see docs/DELIVERY.md. Failures are described by status only, so a
// token, address or message body never reaches a log or the database.
//   Resend: POST /emails with a bearer key; Idempotency-Key prevents repeats.
//   Telegram: POST /bot<token>/sendMessage with chat_id and text (1-4096 characters).

export type SendResult = { ok: true } | { ok: false; error: string };

const TIMEOUT_MS = 10_000;

type Fetch = typeof fetch;

async function post(
  fetcher: Fetch,
  url: string,
  headers: Record<string, string>,
  body: object,
): Promise<SendResult> {
  try {
    const response = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
    });
    if (response.ok) return { ok: true };
    return { ok: false, error: `The provider answered HTTP ${response.status}` };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return { ok: false, error: timedOut ? "The provider did not answer in time" : "The provider could not be reached" };
  }
}

export function sendEmail(
  config: NonNullable<EmailConfig>,
  message: { to: string; subject: string; text: string; key: string },
  fetcher: Fetch = fetch,
): Promise<SendResult> {
  return post(
    fetcher,
    `${config.baseUrl}/emails`,
    { authorization: `Bearer ${config.apiKey}`, "idempotency-key": message.key },
    { from: config.from, to: [message.to], subject: message.subject.slice(0, 200), text: message.text },
  );
}

export function sendTelegram(
  config: NonNullable<TelegramConfig>,
  message: { text: string; chatId?: string | null },
  fetcher: Fetch = fetch,
): Promise<SendResult> {
  return post(
    fetcher,
    `${config.baseUrl}/bot${config.token}/sendMessage`,
    {},
    { chat_id: message.chatId || config.chatId, text: message.text.slice(0, 4000), disable_web_page_preview: true },
  );
}
