"use server";

import { z } from "zod";

import { getViewer } from "@/features/auth/session";
import { cleanFilename } from "@/features/documents/rules";
import type { UploadTicket } from "@/features/documents/upload";
import { dispatchOutboxSoon } from "@/features/outbox/dispatch";
import type { UploadOutcome } from "@/features/uploads/process";
import { runDataAction, type ActionResult } from "@/lib/action";
import { AppError, unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

import { chatFileProblem, chatTypeFor, MAX_CHAT_MESSAGE } from "./rules";
import { completeChatUpload, startChatUpload } from "./uploads";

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
    await participant();
    const parsed = startSchema.safeParse(input);
    if (!parsed.success) throw new AppError("VALIDATION", "Choose a file to attach.");
    const { orderId, name, size } = parsed.data;
    const problem = chatFileProblem(name, size);
    if (problem) throw new AppError("VALIDATION", problem);
    return startChatUpload({ orderId, name, size, type: chatTypeFor(name)! });
  });
}

export async function finishChatUploadAction(
  uploadId: string,
): Promise<ActionResult<UploadOutcome>> {
  return runDataAction("chat.finish_upload", async () => {
    const viewer = await participant();
    const parsed = uuidSchema.safeParse(uploadId);
    if (!parsed.success) throw new AppError("NOT_FOUND", "Upload not found.");
    return completeChatUpload(viewer.id, parsed.data);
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
    await participant();
    const parsed = messageSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION", parsed.error.issues[0]?.message ?? "Check your message.");
    }
    const supabase = await createSupabaseServerClient();
    const rows = unwrap(
      "send chat message",
      await supabase.rpc("send_chat_message", {
        p_order_id: parsed.data.orderId,
        p_body: parsed.data.body,
        p_upload_id: parsed.data.uploadId ?? undefined,
      }),
    );
    const result = rows[0];
    if (result?.outcome === "blocked") {
      return { sent: false as const, reason: result.reason ?? "This message was not sent." };
    }
    dispatchOutboxSoon();
    return { sent: true as const };
  });
}
