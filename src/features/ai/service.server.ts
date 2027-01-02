import "server-only";

import { serverEnv } from "@/lib/env/server";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";

import {
createProvider,
MAX_OUTPUT_TOKENS,
prepareHistory,
type ChatTurn,
type ProviderKind,
} from "./provider";

/**
 * Sends one message and stores the answer.
 *
 * The database first checks the plan and uses one message from the quota. The
 * provider is then called from here, with a key the browser never sees. If the
 * provider fails the message is given back, so a buyer never pays for an error.
 */
export async function sendAiMessage(input: { conversationId: string; content: string; buyerId: string }) {
 return sendAiMessageFirebase(input);
}

async function sendAiMessageFirebase(input: { conversationId: string; content: string; buyerId: string }) {
  const [core, runtime] = await Promise.all([import("../ai-firebase/core"), import("../orders-firebase/runtime")]);
  const deps = runtime.orderDeps();
  const started = await core.beginAiMessage(deps, input);
  const giveBack = async () => {
    // The scheduler also frees a message that stays reserved too long.
    await core.failAiMessage(deps, input.buyerId, started.usageId).catch((error) => logger.warn("Could not return an AI message", { error }));
  };
  const provider = createProvider(started.provider as ProviderKind, serverEnv());
  if (!provider) {
    await giveBack();
    throw new AppError("UNAVAILABLE", "This service is not available right now. Try again later.");
  }
  let reply: Awaited<ReturnType<typeof provider.complete>>;
  try {
    reply = await provider.complete({ model: started.model, system: started.systemPrompt, messages: prepareHistory(started.history as ChatTurn[]), maxTokens: MAX_OUTPUT_TOKENS });
  } catch (error) {
    logger.error("AI provider call failed", { error, provider: started.provider });
    await giveBack();
    throw new AppError("UNAVAILABLE", "The AI service did not answer. Your message was not counted. Try again in a moment.");
  }
  await core.finishAiMessage(deps, { buyerId: input.buyerId, usageId: started.usageId, content: reply.text, inputTokens: reply.inputTokens, outputTokens: reply.outputTokens });
}
