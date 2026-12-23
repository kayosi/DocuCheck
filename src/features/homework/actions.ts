"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireRole } from "@/features/auth/session";
import { cleanFilename } from "@/features/documents/rules";
import type { UploadTicket } from "@/features/documents/upload";
import { dispatchOutboxSoon } from "@/features/outbox/dispatch";
import { chatTypeFor } from "@/features/chat/rules";
import type { UploadOutcome } from "@/features/uploads/process";
import { runDataAction, type ActionResult } from "@/lib/action";
import { AppError, unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

import {
  createHomeworkSchema,
  MAX_HOMEWORK_FILE_BYTES,
  messageSchema,
  offerSchema,
  parseAmountToCents,
  paySchema,
} from "./rules";
import { completeHomeworkUpload, startHomeworkUpload } from "./uploads";

// The database functions decide who may do what from the verified session. The
// role checks here are a first, cheaper line.

function firstIssue(error: z.ZodError, fallback = "Check what you entered."): AppError {
  return new AppError("VALIDATION", error.issues[0]?.message ?? fallback);
}

function amountOrThrow(text: string): number {
  const cents = parseAmountToCents(text);
  if (cents === null || cents < 100) throw new AppError("VALIDATION", "Enter a valid amount.");
  return cents;
}

function refresh(id: string) {
  revalidatePath(`/buyer/homework/${id}`);
  revalidatePath(`/admin/homework/${id}`);
  revalidatePath("/buyer/homework");
  revalidatePath("/admin/homework");
  dispatchOutboxSoon();
}

export async function startHomeworkUploadAction(input: {
  name: string;
  size: number;
}): Promise<ActionResult<UploadTicket>> {
  return runDataAction("homework.start_upload", async () => {
    await requireRole("buyer");
    const parsed = z
      .object({ name: z.string().max(1000).transform(cleanFilename), size: z.number().int().nonnegative() })
      .safeParse(input);
    if (!parsed.success) throw new AppError("VALIDATION", "Choose a file to attach.");
    const { name, size } = parsed.data;
    const type = chatTypeFor(name);
    if (!type) throw new AppError("VALIDATION", "Attach a PDF, Word (.docx), PNG or JPEG file.");
    if (size === 0) throw new AppError("VALIDATION", "That file is empty.");
    if (size > MAX_HOMEWORK_FILE_BYTES) throw new AppError("VALIDATION", "The file must be 25 MB or smaller.");
    return startHomeworkUpload({ name, size, type });
  });
}

export async function finishHomeworkUploadAction(
  uploadId: string,
): Promise<ActionResult<UploadOutcome>> {
  return runDataAction("homework.finish_upload", async () => {
    const viewer = await requireRole("buyer");
    const id = uuidSchema.safeParse(uploadId);
    if (!id.success) throw new AppError("NOT_FOUND", "Upload not found.");
    return completeHomeworkUpload(viewer.id, id.data);
  });
}

export async function createHomeworkAction(
  input: z.input<typeof createHomeworkSchema>,
): Promise<ActionResult<{ id: string }>> {
  return runDataAction("homework.create", async () => {
    await requireRole("buyer");
    const parsed = createHomeworkSchema.safeParse(input);
    if (!parsed.success) throw firstIssue(parsed.error);
    const { requestId, uploadId, notes, dueAt, amount, currency } = parsed.data;
    const offer = amount.trim() === "" ? null : amountOrThrow(amount);
    const supabase = await createSupabaseServerClient();
    const id = unwrap(
      "create homework",
      await supabase.rpc("buyer_create_homework", {
        p_request_id: requestId,
        p_upload_id: uploadId ?? (null as unknown as string),
        p_notes: notes,
        p_due_at: dueAt,
        p_offer_cents: offer ?? (null as unknown as number),
        p_currency: currency,
      }),
    );
    refresh(id);
    return { id };
  });
}

type Side = "buyer" | "admin";

export async function sendHomeworkMessageAction(
  side: Side,
  input: { id: string; body: string },
): Promise<ActionResult<true>> {
  return runDataAction("homework.send", async () => {
    await requireRole(side);
    const parsed = messageSchema.safeParse(input);
    if (!parsed.success) throw firstIssue(parsed.error);
    const supabase = await createSupabaseServerClient();
    unwrap(
      "send homework message",
      await supabase.rpc(side === "admin" ? "admin_homework_send" : "buyer_homework_send", {
        p_id: parsed.data.id,
        p_body: parsed.data.body,
      }),
    );
    refresh(parsed.data.id);
    return true as const;
  });
}

export async function offerHomeworkPriceAction(
  side: Side,
  input: { id: string; amount: string },
): Promise<ActionResult<true>> {
  return runDataAction("homework.offer", async () => {
    await requireRole(side);
    const parsed = offerSchema.safeParse(input);
    if (!parsed.success) throw firstIssue(parsed.error);
    const supabase = await createSupabaseServerClient();
    unwrap(
      "offer homework price",
      await supabase.rpc(side === "admin" ? "admin_homework_offer" : "buyer_homework_offer", {
        p_id: parsed.data.id,
        p_amount_cents: amountOrThrow(parsed.data.amount),
      }),
    );
    refresh(parsed.data.id);
    return true as const;
  });
}

export async function acceptHomeworkPriceAction(side: Side, id: string): Promise<ActionResult<true>> {
  return runDataAction("homework.accept", async () => {
    await requireRole(side);
    const parsed = uuidSchema.safeParse(id);
    if (!parsed.success) throw new AppError("NOT_FOUND", "Request not found.");
    const supabase = await createSupabaseServerClient();
    unwrap(
      "accept homework price",
      await supabase.rpc(side === "admin" ? "admin_homework_accept" : "buyer_homework_accept", {
        p_id: parsed.data,
      }),
    );
    refresh(parsed.data);
    return true as const;
  });
}

export async function closeHomeworkAction(side: Side, id: string): Promise<ActionResult<true>> {
  return runDataAction("homework.close", async () => {
    await requireRole(side);
    const parsed = uuidSchema.safeParse(id);
    if (!parsed.success) throw new AppError("NOT_FOUND", "Request not found.");
    const supabase = await createSupabaseServerClient();
    unwrap(
      "close homework",
      side === "admin"
        ? await supabase.rpc("admin_homework_close", { p_id: parsed.data })
        : await supabase.rpc("buyer_homework_close", { p_id: parsed.data }),
    );
    refresh(parsed.data);
    return true as const;
  });
}

export async function reportHomeworkPaymentAction(input: {
  id: string;
  method: string;
  reference: string;
  note?: string;
}): Promise<ActionResult<true>> {
  return runDataAction("homework.report_payment", async () => {
    await requireRole("buyer");
    const parsed = paySchema.safeParse(input);
    if (!parsed.success) throw firstIssue(parsed.error);
    const supabase = await createSupabaseServerClient();
    unwrap(
      "report homework payment",
      await supabase.rpc("buyer_homework_pay", {
        p_id: parsed.data.id,
        p_method: parsed.data.method,
        p_reference: parsed.data.reference,
        p_note: parsed.data.note ?? "",
      }),
    );
    refresh(parsed.data.id);
    return true as const;
  });
}

export async function confirmHomeworkPaymentAction(input: {
  id: string;
  method: string;
  reference: string;
  note?: string;
}): Promise<ActionResult<true>> {
  return runDataAction("homework.confirm_payment", async () => {
    await requireRole("admin");
    const parsed = paySchema.safeParse(input);
    if (!parsed.success) throw firstIssue(parsed.error);
    const supabase = await createSupabaseServerClient();
    unwrap(
      "confirm homework payment",
      await supabase.rpc("admin_homework_confirm_payment", {
        p_id: parsed.data.id,
        p_method: parsed.data.method,
        p_reference: parsed.data.reference,
        p_note: parsed.data.note ?? undefined,
      }),
    );
    refresh(parsed.data.id);
    return true as const;
  });
}
