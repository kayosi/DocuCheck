// The AI provider adapter. The server calls a provider's HTTP API with a key
// that only the server holds. Nothing here is client code, and no provider is
// named in what buyers see. Which provider and model a service uses is chosen
// by the administrator, and the model name is the provider's own.
//
// These calls are built from each provider's public API documentation. They have
// not been run against the live services from this code base: before switching a
// service on, send a test message from a buyer account (see docs/SUBSCRIPTIONS.md).

export type ProviderKind = "anthropic" | "openai";
export type ChatTurn = { role: "user" | "assistant"; content: string };

export type ProviderRequest = {
  model: string;
  system: string;
  messages: ChatTurn[];
  maxTokens: number;
};

/** What the provider says it used. Null when it did not say, never a guess. */
export type ProviderUsage = { inputTokens: number | null; outputTokens: number | null };
export type ProviderReply = { text: string } & ProviderUsage;

export interface AiProvider {
  readonly kind: ProviderKind;
  complete(request: ProviderRequest): Promise<ProviderReply>;
}

const count = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;

export function anthropicUsage(payload: unknown): ProviderUsage {
  const usage = (payload as { usage?: { input_tokens?: unknown; output_tokens?: unknown } } | null)?.usage;
  return { inputTokens: count(usage?.input_tokens), outputTokens: count(usage?.output_tokens) };
}

export function openAiUsage(payload: unknown): ProviderUsage {
  const usage = (payload as { usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } } | null)?.usage;
  return { inputTokens: count(usage?.prompt_tokens), outputTokens: count(usage?.completion_tokens) };
}

/** A provider call that failed. The message never contains the provider's reply. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export const MAX_HISTORY_CHARS = 24_000;
export const MAX_OUTPUT_TOKENS = 2_000;
export const PROVIDER_TIMEOUT_MS = 60_000;

/**
 * Makes the stored history safe to send. The conversation may start with an
 * answer whose question has expired, or have two questions in a row after a
 * failed answer: providers want a question first, so leading answers are
 * dropped and neighbours with the same role are joined. The oldest turns go
 * first when the whole is too long; the newest turn is always kept.
 */
export function prepareHistory(history: ChatTurn[], maxChars = MAX_HISTORY_CHARS): ChatTurn[] {
  const merged: ChatTurn[] = [];
  for (const turn of history) {
    const last = merged.at(-1);
    if (last && last.role === turn.role) {
      last.content = `${last.content}\n\n${turn.content}`;
    } else {
      merged.push({ role: turn.role, content: turn.content });
    }
  }
  while (merged.length > 0 && merged[0]!.role !== "user") merged.shift();

  let total = merged.reduce((sum, turn) => sum + turn.content.length, 0);
  while (merged.length > 1 && total > maxChars) {
    total -= merged.shift()!.content.length;
    // Keep a question first.
    while (merged.length > 1 && merged[0]!.role !== "user") {
      total -= merged.shift()!.content.length;
    }
  }
  return merged;
}

type Fetch = typeof fetch;

type Options = { apiKey: string; fetch?: Fetch; timeoutMs?: number };

async function post(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  { fetch: fetcher = fetch, timeoutMs = PROVIDER_TIMEOUT_MS }: Options,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new ProviderError("The provider could not be reached");
  }
  if (!response.ok) {
    throw new ProviderError(`The provider refused the request (${response.status})`, response.status);
  }
  try {
    return await response.json();
  } catch {
    throw new ProviderError("The provider sent a reply that could not be read");
  }
}

export function anthropicBody(request: ProviderRequest) {
  return {
    model: request.model,
    max_tokens: request.maxTokens,
    system: request.system,
    messages: request.messages,
  };
}

export function parseAnthropic(payload: unknown): string {
  const content = (payload as { content?: { type?: string; text?: string }[] } | null)?.content;
  const text = Array.isArray(content)
    ? content
        .filter((block) => block?.type === "text" && typeof block.text === "string")
        .map((block) => block.text)
        .join("")
    : "";
  if (!text.trim()) throw new ProviderError("The provider returned no text");
  return text;
}

export function openAiBody(request: ProviderRequest) {
  return {
    model: request.model,
    max_completion_tokens: request.maxTokens,
    messages: [{ role: "system", content: request.system }, ...request.messages],
  };
}

export function parseOpenAi(payload: unknown): string {
  const text = (payload as { choices?: { message?: { content?: unknown } }[] } | null)?.choices?.[0]
    ?.message?.content;
  if (typeof text !== "string" || !text.trim()) {
    throw new ProviderError("The provider returned no text");
  }
  return text;
}

export function anthropicProvider(options: Options): AiProvider {
  return {
    kind: "anthropic",
    async complete(request) {
      const payload = await post(
        "https://api.anthropic.com/v1/messages",
        { "x-api-key": options.apiKey, "anthropic-version": "2023-06-01" },
        anthropicBody(request),
        options,
      );
      return { text: parseAnthropic(payload), ...anthropicUsage(payload) };
    },
  };
}

export function openAiProvider(options: Options): AiProvider {
  return {
    kind: "openai",
    async complete(request) {
      const payload = await post(
        "https://api.openai.com/v1/chat/completions",
        { authorization: `Bearer ${options.apiKey}` },
        openAiBody(request),
        options,
      );
      return { text: parseOpenAi(payload), ...openAiUsage(payload) };
    },
  };
}

/** The key each provider needs, by the name of the server setting that holds it. */
export const PROVIDER_KEY_NAMES: Record<ProviderKind, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
};

/** Returns the provider, or null when its key has not been set on the server. */
export function createProvider(
  kind: ProviderKind,
  keys: { ANTHROPIC_API_KEY?: string; OPENAI_API_KEY?: string },
  fetcher?: Fetch,
): AiProvider | null {
  const apiKey = kind === "anthropic" ? keys.ANTHROPIC_API_KEY : keys.OPENAI_API_KEY;
  if (!apiKey) return null;
  const options = { apiKey, fetch: fetcher };
  return kind === "anthropic" ? anthropicProvider(options) : openAiProvider(options);
}
