// How email and Telegram messages are sent, from server environment variables.
// Pure, so it can be tested; read it through send.server.ts. Names variables in
// problems, never their values.

export type EmailConfig = { apiKey: string; from: string; baseUrl: string } | null;
export type TelegramConfig = { token: string; chatId: string; baseUrl: string } | null;

export type OutboxConfig = {
  email: EmailConfig;
  telegram: TelegramConfig;
  problems: string[];
};

// Where a secret may be sent: the provider, or a stand-in on this machine.
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/;
const RESEND_BASE = /^https:\/\/api\.resend\.com$/;
const TELEGRAM_BASE = /^https:\/\/api\.telegram\.org$/;

const clean = (value: string | undefined) => value?.trim() ?? "";
const base = (value: string | undefined, fallback: string) =>
  clean(value).replace(/\/+$/, "") || fallback;

export function readOutboxConfig(source: Record<string, string | undefined>): OutboxConfig {
  const problems: string[] = [];
  let email: EmailConfig = null;
  let telegram: TelegramConfig = null;

  const provider = clean(source.EMAIL_PROVIDER).toLowerCase() || "none";
  if (provider === "resend") {
    const apiKey = clean(source.RESEND_API_KEY);
    const from = clean(source.EMAIL_FROM);
    const baseUrl = base(source.RESEND_API_BASE_URL, "https://api.resend.com");
    if (!apiKey || !from) {
      problems.push("EMAIL_PROVIDER=resend needs RESEND_API_KEY and EMAIL_FROM.");
    } else if (!RESEND_BASE.test(baseUrl) && !LOCAL.test(baseUrl)) {
      problems.push("RESEND_API_BASE_URL is not a Resend address.");
    } else {
      email = { apiKey, from, baseUrl };
    }
  } else if (provider !== "none") {
    problems.push("EMAIL_PROVIDER must be none or resend.");
  }

  const token = clean(source.TELEGRAM_BOT_TOKEN);
  const chatId = clean(source.TELEGRAM_ADMIN_CHAT_ID);
  if (token || chatId) {
    const baseUrl = base(source.TELEGRAM_API_BASE_URL, "https://api.telegram.org");
    if (!token || !chatId) {
      problems.push("TELEGRAM_BOT_TOKEN and TELEGRAM_ADMIN_CHAT_ID are both required.");
    } else if (!TELEGRAM_BASE.test(baseUrl) && !LOCAL.test(baseUrl)) {
      problems.push("TELEGRAM_API_BASE_URL is not a Telegram address.");
    } else if (!/^[0-9]{5,15}:[A-Za-z0-9_-]{20,80}$/.test(token)) {
      problems.push("TELEGRAM_BOT_TOKEN does not look like a bot token.");
    } else {
      telegram = { token, chatId, baseUrl };
    }
  }
  return { email, telegram, problems };
}
