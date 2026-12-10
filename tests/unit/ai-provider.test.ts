import { describe, expect, it, vi } from "vitest";

import {
  anthropicBody,
  anthropicProvider,
  createProvider,
  openAiBody,
  openAiProvider,
  anthropicUsage,
  openAiUsage,
  parseAnthropic,
  parseOpenAi,
  prepareHistory,
  ProviderError,
  type ProviderRequest,
} from "@/features/ai/provider";
import { planServicesFrom, savePlanSchema, sendMessageSchema } from "@/features/ai/schemas";

const request: ProviderRequest = {
  model: "some-model",
  system: "Be helpful.",
  messages: [{ role: "user", content: "Hi" }],
  maxTokens: 100,
};

const reply = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe("prepareHistory", () => {
  it("drops answers whose question has expired", () => {
    expect(
      prepareHistory([
        { role: "assistant", content: "An old answer" },
        { role: "user", content: "A question" },
      ]),
    ).toEqual([{ role: "user", content: "A question" }]);
  });

  it("joins neighbours with the same role, as after a failed answer", () => {
    expect(
      prepareHistory([
        { role: "user", content: "First" },
        { role: "user", content: "Second" },
      ]),
    ).toEqual([{ role: "user", content: "First\n\nSecond" }]);
  });

  it("removes the oldest turns first and keeps a question at the front", () => {
    const turns = prepareHistory(
      [
        { role: "user", content: "a".repeat(60) },
        { role: "assistant", content: "b".repeat(60) },
        { role: "user", content: "c".repeat(60) },
      ],
      100,
    );
    expect(turns).toEqual([{ role: "user", content: "c".repeat(60) }]);
  });

  it("always keeps the newest message, however long", () => {
    expect(prepareHistory([{ role: "user", content: "z".repeat(500) }], 10)).toHaveLength(1);
  });

  it("does not change the stored history it is given", () => {
    const stored = [
      { role: "user" as const, content: "One" },
      { role: "user" as const, content: "Two" },
    ];
    prepareHistory(stored);
    expect(stored[0]!.content).toBe("One");
  });
});

describe("provider requests", () => {
  it("builds each provider's body from the same request", () => {
    expect(anthropicBody(request)).toEqual({
      model: "some-model",
      max_tokens: 100,
      system: "Be helpful.",
      messages: request.messages,
    });
    expect(openAiBody(request)).toEqual({
      model: "some-model",
      max_completion_tokens: 100,
      messages: [{ role: "system", content: "Be helpful." }, ...request.messages],
    });
  });

  it("reads the text of each provider's reply", () => {
    expect(parseAnthropic({ content: [{ type: "text", text: "Hello " }, { type: "text", text: "there" }] })).toBe(
      "Hello there",
    );
    expect(parseOpenAi({ choices: [{ message: { content: "Hello there" } }] })).toBe("Hello there");
  });

  it("reads the token counts a provider reports, and nothing it does not", () => {
    expect(anthropicUsage({ usage: { input_tokens: 12, output_tokens: 34 } })).toEqual({
      inputTokens: 12,
      outputTokens: 34,
    });
    expect(openAiUsage({ usage: { prompt_tokens: 5, completion_tokens: 6 } })).toEqual({
      inputTokens: 5,
      outputTokens: 6,
    });
    const unknown = { inputTokens: null, outputTokens: null };
    expect(anthropicUsage({})).toEqual(unknown);
    expect(openAiUsage(null)).toEqual(unknown);
    expect(anthropicUsage({ usage: { input_tokens: -1, output_tokens: "7" } })).toEqual(unknown);
    expect(openAiUsage({ usage: { prompt_tokens: 1.5, completion_tokens: NaN } })).toEqual(unknown);
  });

  it("refuses an empty or unexpected reply", () => {
    expect(() => parseAnthropic({ content: [] })).toThrow(ProviderError);
    expect(() => parseAnthropic(null)).toThrow(ProviderError);
    expect(() => parseOpenAi({ choices: [{ message: { content: "  " } }] })).toThrow(ProviderError);
    expect(() => parseOpenAi({})).toThrow(ProviderError);
  });

  it("sends the key in the header and the body to the provider's own host", async () => {
    const fetcher = reply({ content: [{ type: "text", text: "ok" }] });
    const answer = await anthropicProvider({ apiKey: "secret-key", fetch: fetcher as never }).complete(request);
    expect(answer.text).toBe("ok");
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("secret-key");
    expect(String(init.body)).not.toContain("secret-key");

    const second = reply({ choices: [{ message: { content: "ok" } }] });
    await openAiProvider({ apiKey: "other-key", fetch: second as never }).complete(request);
    const [openUrl, openInit] = second.mock.calls[0] as unknown as [string, RequestInit];
    expect(openUrl).toBe("https://api.openai.com/v1/chat/completions");
    expect((openInit.headers as Record<string, string>).authorization).toBe("Bearer other-key");
  });

  it("fails without leaking the provider's reply or the key", async () => {
    const fetcher = reply({ error: { message: "key sk-leak is invalid" } }, 401);
    const error = await anthropicProvider({ apiKey: "sk-leak", fetch: fetcher as never })
      .complete(request)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).status).toBe(401);
    expect((error as ProviderError).message).not.toContain("sk-leak");
  });

  it("treats a network failure as a provider error", async () => {
    const fetcher = vi.fn(async () => {
      throw new Error("socket closed with sk-leak");
    });
    const error = await openAiProvider({ apiKey: "sk-leak", fetch: fetcher as never })
      .complete(request)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).message).not.toContain("sk-leak");
  });

  it("is unavailable until its key is set", () => {
    expect(createProvider("anthropic", {})).toBeNull();
    expect(createProvider("openai", { ANTHROPIC_API_KEY: "x" })).toBeNull();
    expect(createProvider("openai", { OPENAI_API_KEY: "x" })?.kind).toBe("openai");
  });
});

describe("AI form rules", () => {
  it("builds a plan's services from the form fields", () => {
    expect(
      planServicesFrom({
        include_assistant: "on",
        quota_assistant: "50",
        include_editor: "on",
        quota_editor: "20",
        quota_design: "99",
      }),
    ).toEqual([
      { code: "assistant", quota: 50 },
      { code: "editor", quota: 20 },
    ]);
  });

  it("rejects a plan with no services or a bad quota", () => {
    expect(planServicesFrom({})).toHaveProperty("error");
    expect(planServicesFrom({ include_editor: "on", quota_editor: "0" })).toHaveProperty("error");
    expect(planServicesFrom({ include_editor: "on", quota_editor: "1.5" })).toHaveProperty("error");
  });

  it("turns a price in KES into cents without rounding errors", () => {
    const parse = (priceKes: string) =>
      savePlanSchema.safeParse({ code: "bundle", name: "Bundle", priceKes, durationDays: "30" });
    expect(parse("500").data?.priceKes).toBe(50000);
    expect(parse("499.50").data?.priceKes).toBe(49950);
    expect(parse("0.10").data?.priceKes).toBe(10);
    expect(parse("0").success).toBe(false);
    expect(parse("-5").success).toBe(false);
    expect(parse("12abc").success).toBe(false);
  });

  it("limits the length of a chat message", () => {
    const conversationId = "6f1c1d0e-7c1c-4f5a-8e8e-0a5b5d2d9c11";
    expect(sendMessageSchema.safeParse({ conversationId, content: "  " }).success).toBe(false);
    expect(sendMessageSchema.safeParse({ conversationId, content: "x".repeat(8001) }).success).toBe(false);
    expect(sendMessageSchema.safeParse({ conversationId, content: "Hello" }).success).toBe(true);
  });
});
