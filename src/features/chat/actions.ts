"use server";

import { z } from "zod";

import { getViewer } from "@/features/auth/session";
import { cleanFilename } from "@/features/documents/rules";
import type { UploadTicket } from "@/features/documents/upload";
import { dispatchOutboxSoon } from "@/features/outbox/dispatch";
import type { UploadOutcome } from "@/features/uploads/process";
import { runDataAction,type ActionResult } from "@/lib/action";
import { AppError } from "@/lib/errors";
import { uuidSchema } from "@/lib/validation";

import { chatFileProblem,MAX_CHAT_MESSAGE } from "./rules";

// Only the buyer and the checker of an order may talk in it. The database
// function decides who that is from the verified session.

async function participant() {
  const viewer = await getViewer();
  if (!viewer || (viewer.role !== "buyer" && viewer.role !== "seller") || viewer.status !== "active") {
    throw new AppError("FORBIDDEN");
  }
  return viewer;
}

const startSchema = z.object({
  orderId: uuidSchema,
  name: z.string().max(1000).transform(cleanFilename),
  size: z.number().int().nonnegative(),
});

export async function startChatUploadAction(input: {
  orderId: string;
  name: string;
  size: number;
}): Promise<ActionResult<UploadTicket>> {
  return runDataAction("chat.start_upload", async () => {
    const viewer = await participant();
    const parsed = startSchema.safeParse(input);
    if (!parsed.success) throw new AppError("VALIDATION", "Choose a file to attach.");
    const { orderId, name, size } = parsed.data;
    const problem = chatFileProblem(name, size);
    if (problem) throw new AppError("VALIDATION", problem);
    const [{ registerChatUpload }, { reportDeps }] = await Promise.all([import("../orders-firebase/chat"), import("../orders-firebase/runtime")]);
    return registerChatUpload(reportDeps(), { userId: viewer.id, orderId, filename: name, sizeBytes: size });
  });
}

export async function finishChatUploadAction(
  uploadId: string,
): Promise<ActionResult<UploadOutcome>> {
  return runDataAction("chat.finish_upload", async () => {
    const viewer = await participant();
    const parsed = uuidSchema.safeParse(uploadId);
    if (!parsed.success) throw new AppError("NOT_FOUND", "Upload not found.");
    const [{ completeChatUpload: complete }, { reportDeps }, { getMalwareScanner, runScan }] = await Promise.all([
      import("../orders-firebase/chat"), import("../orders-firebase/runtime"), import("../documents/scanner"),
    ]);
    return complete(reportDeps(), viewer.id, parsed.data, (file) => runScan(getMalwareScanner(), file));
  });
}

const messageSchema = z.object({
  orderId: uuidSchema,
  body: z.string().max(MAX_CHAT_MESSAGE, "Use 2000 characters or fewer"),
  uploadId: uuidSchema.nullable(),
});

export type SendOutcome = { sent: true } | { sent: false; reason: string };

export async function sendChatMessageAction(input: {
  orderId: string;
  body: string;
  uploadId: string | null;
}): Promise<ActionResult<SendOutcome>> {
  return runDataAction("chat.send", async () => {
    const viewer = await participant();
    const parsed = messageSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION", parsed.error.issues[0]?.message ?? "Check your message.");
    }
    const [{ sendChatMessage }, { orderDeps }] = await Promise.all([import("../orders-firebase/chat"), import("../orders-firebase/runtime")]);
    const result = await sendChatMessage(orderDeps(), { userId: viewer.id, orderId: parsed.data.orderId, body: parsed.data.body, uploadId: parsed.data.uploadId });
    if (result.outcome === "blocked") return { sent: false as const, reason: result.reason };
    dispatchOutboxSoon();
    return { sent: true as const };
  });
}
