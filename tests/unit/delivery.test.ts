import { describe, expect, it, vi } from "vitest";

import { jobState } from "@/features/booking/rules";
import { chatFileProblem, chatTypeFor } from "@/features/chat/rules";
import { readOutboxConfig } from "@/features/outbox/config";
import { sendEmail, sendTelegram } from "@/features/outbox/providers";
import { reportProblem, reportTypeFor } from "@/features/reports/rules";

const TOKEN = "123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

describe("report file rules", () => {
  it("accepts a PDF for reports and an image for the screenshot", () => {
    expect(reportTypeFor("ai_report", "a.PDF")).toBe("application/pdf");
    expect(reportTypeFor("similarity_report", "a.pdf")).toBe("application/pdf");
    expect(reportTypeFor("screenshot", "s.png")).toBe("image/png");
    expect(reportTypeFor("screenshot", "s.jpeg")).toBe("image/jpeg");
  });
  it("refuses the wrong type or size for each field", () => {
    expect(reportProblem("ai_report", "a.png", 100)).toMatch(/PDF/);
    expect(reportProblem("screenshot", "s.pdf", 100)).toMatch(/PNG or JPEG/);
    expect(reportProblem("ai_report", "a.pdf", 0)).toMatch(/empty/);
    expect(reportProblem("ai_report", "a.pdf", 26 * 1024 * 1024)).toMatch(/25 MB/);
    expect(reportProblem("screenshot", "s.png", 11 * 1024 * 1024)).toMatch(/10 MB/);
    expect(reportProblem("ai_report", "a.pdf", 1000)).toBeNull();
  });
});

describe("chat file rules", () => {
  it("accepts documents and images only", () => {
    expect(chatTypeFor("n.docx")).toContain("wordprocessingml");
    expect(chatTypeFor("n.exe")).toBeNull();
    expect(chatTypeFor("constructor")).toBeNull();
    expect(chatFileProblem("n.pdf", 11 * 1024 * 1024)).toMatch(/10 MB/);
    expect(chatFileProblem("n.pdf", 100)).toBeNull();
  });
});

describe("a job whose reports are handed in", () => {
  const base = { release_reason: null, order_status: "assigned" as const };
  it("is waiting for the security check, never late", () => {
    const job = { ...base, upload_due_at: "2026-01-01T00:00:00Z", reports_submitted_at: "2026-01-01T00:00:00Z" };
    expect(jobState(job, Date.parse("2026-06-01T00:00:00Z"))).toBe("submitted");
  });
  it("is late when nothing was handed in", () => {
    expect(jobState({ ...base, upload_due_at: "2026-01-01T00:00:00Z" }, Date.parse("2026-06-01T00:00:00Z"))).toBe("late");
  });
});

describe("outbox configuration", () => {
  it("sends nothing by default", () => {
    expect(readOutboxConfig({})).toEqual({ email: null, telegram: null, problems: [] });
  });
  it("needs every setting, and names the variable, never the value", () => {
    const result = readOutboxConfig({ EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_secret_value" });
    expect(result.email).toBeNull();
    expect(result.problems.join(" ")).toContain("EMAIL_FROM");
    expect(JSON.stringify(result)).not.toContain("re_secret_value");
  });
  it("only sends secrets to the provider or this machine", () => {
    const bad = readOutboxConfig({
      EMAIL_PROVIDER: "resend",
      RESEND_API_KEY: "re_x",
      EMAIL_FROM: "a@b.test",
      RESEND_API_BASE_URL: "https://evil.example",
      TELEGRAM_BOT_TOKEN: TOKEN,
      TELEGRAM_ADMIN_CHAT_ID: "42",
      TELEGRAM_API_BASE_URL: "https://api.telegram.org.evil.example",
    });
    expect(bad.email).toBeNull();
    expect(bad.telegram).toBeNull();
    expect(bad.problems).toHaveLength(2);
    const local = readOutboxConfig({
      TELEGRAM_BOT_TOKEN: TOKEN,
      TELEGRAM_ADMIN_CHAT_ID: "42",
      TELEGRAM_API_BASE_URL: "http://127.0.0.1:54777",
    });
    expect(local.telegram?.baseUrl).toBe("http://127.0.0.1:54777");
  });
  it("rejects an unknown email provider", () => {
    expect(readOutboxConfig({ EMAIL_PROVIDER: "smtp" }).problems).toHaveLength(1);
  });
});

describe("message providers", () => {
  const email = { apiKey: "re_key", from: "Academic Tools Hub <no-reply@example.test>", baseUrl: "https://api.resend.com" };
  const telegram = { token: TOKEN, chatId: "42", baseUrl: "https://api.telegram.org" };

  it("posts an email with a bearer key and an idempotency key", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    const result = await sendEmail(email, { to: "b@x.test", subject: "S", text: "T", key: "k1" }, fetcher);
    expect(result).toEqual({ ok: true });
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.headers.authorization).toBe("Bearer re_key");
    expect(init.headers["idempotency-key"]).toBe("k1");
    expect(JSON.parse(init.body)).toMatchObject({ to: ["b@x.test"], subject: "S", text: "T" });
  });

  it("posts a Telegram message to the configured chat", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    await sendTelegram(telegram, { text: "hello" }, fetcher);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(JSON.parse(init.body)).toMatchObject({ chat_id: "42", text: "hello" });
  });

  it("reports a failure by status only, never the key, token or body", async () => {
    const refusal = vi.fn().mockResolvedValue(new Response(`bad ${TOKEN} re_key`, { status: 401 }));
    const failed = await sendTelegram(telegram, { text: "x" }, refusal);
    expect(failed).toEqual({ ok: false, error: "The provider answered HTTP 401" });
    const down = vi.fn().mockRejectedValue(new Error(`connect ${TOKEN}`));
    const result = await sendEmail(email, { to: "b@x.test", subject: "S", text: "T", key: "k" }, down);
    expect(JSON.stringify(result)).not.toContain(TOKEN);
    expect(result.ok).toBe(false);
  });

  it("cuts an overlong Telegram message to the limit", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    await sendTelegram(telegram, { text: "a".repeat(9000) }, fetcher);
    expect(JSON.parse(fetcher.mock.calls[0]![1].body).text.length).toBeLessThanOrEqual(4096);
  });
});

describe("sendTelegram destination", () => {
  it("sends to the chat a message names, and to the administrator's chat otherwise", async () => {
    const calls: string[] = [];
    const fetcher = (async (_url: string, init: { body: string }) => {
      calls.push(JSON.parse(init.body).chat_id);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as never;
    const config = { token: "123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ", chatId: "111", baseUrl: "https://api.telegram.org" };
    await sendTelegram(config, { text: "a", chatId: "999" }, fetcher);
    await sendTelegram(config, { text: "b" }, fetcher);
    await sendTelegram(config, { text: "c", chatId: null }, fetcher);
    expect(calls).toEqual(["999", "111", "111"]);
  });
});
