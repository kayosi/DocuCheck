import "server-only";

import { after } from "next/server";

import { logger } from "@/lib/logger";

import { runOutbox } from "./send.server";

/**
 * Sends queued messages right after the current response, so a serious claim
 * reaches the administrator at once. The scheduled job is the safety net: the
 * message stays queued if this fails.
 */
export function dispatchOutboxSoon(): void {
  try {
    after(async () => {
      try {
        await runOutbox();
      } catch (error) {
        logger.error("Immediate message dispatch failed", { error });
      }
    });
  } catch (error) {
    logger.warn("Could not schedule message dispatch", { error });
  }
}
