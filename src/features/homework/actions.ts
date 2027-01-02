"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireRole } from "@/features/auth/session";
import { chatTypeFor } from "@/features/chat/rules";
import { cleanFilename } from "@/features/documents/rules";
import type { UploadTicket } from "@/features/documents/upload";
import { dispatchOutboxSoon } from "@/features/outbox/dispatch";
import type { UploadOutcome } from "@/features/uploads/process";
import { runDataAction,type ActionResult } from "@/lib/action";
import { AppError } from "@/lib/errors";
import { uuidSchema } from "@/lib/validation";

import {
createHomeworkSchema,
MAX_HOMEWORK_FILE_BYTES,
messageSchema,
offerSchema,
parseAmountToCents,
paySchema,
} from "./rules";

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

async function fb() {
  const [core, runtime] = await Promise.all([import("../homework-firebase/core"), import("../orders-firebase/runtime")]);
  return { core, deps: runtime.orderDeps(), reportDeps: runtime.reportDeps() };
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
    const viewer = await requireRole("buyer");
    const { core, reportDeps } = await fb();
    return core.registerHomeworkUpload(reportDeps, { userId: viewer.id, filename: name, sizeBytes: size });
  });
}

export async function finishHomeworkUploadAction(
  uploadId: string,
): Promise<ActionResult<UploadOutcome>> {
  return runDataAction("homework.finish_upload", async () => {
    const viewer = await requireRole("buyer");
    const id = uuidSchema.safeParse(uploadId);
    if (!id.success) throw new AppError("NOT_FOUND", "Upload not found.");
    const [{ core, reportDeps }, { getMalwareScanner, runScan }] = await Promise.all([fb(), import("../documents/scanner")]);
    return core.completeHomeworkUpload(reportDeps, viewer.id, id.data, (file) => runScan(getMalwareScanner(), file));
  });
}

export async function createHomeworkAction(
  input: z.input<typeof createHomeworkSchema>,
): Promise<ActionResult<{ id: string }>> {
  return runDataAction("homework.create", async () => {
    const viewer = await requireRole("buyer");
    const parsed = createHomeworkSchema.safeParse(input);
    if (!parsed.success) throw firstIssue(parsed.error);
    const { requestId, uploadId, notes, dueAt, amount, currency } = parsed.data;
    const offer = amount.trim() === "" ? null : amountOrThrow(amount);
    const { core, deps } = await fb();
    const id = await core.createHomework(deps, { buyerId: viewer.id, requestId, uploadId, notes, dueAt, offerCents: offer, currency });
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
    const viewer = await requireRole(side);
    const parsed = messageSchema.safeParse(input);
    if (!parsed.success) throw firstIssue(parsed.error);
    const { core, deps } = await fb();
    await core.sendMessage(deps, { id: parsed.data.id, actor: { id: viewer.id, side }, body: parsed.data.body });
    refresh(parsed.data.id);
    return true as const;
  });
}

export async function offerHomeworkPriceAction(
  side: Side,
  input: { id: string; amount: string },
): Promise<ActionResult<true>> {
  return runDataAction("homework.offer", async () => {
    const viewer = await requireRole(side);
    const parsed = offerSchema.safeParse(input);
    if (!parsed.success) throw firstIssue(parsed.error);
    const { core, deps } = await fb();
    await core.offerPrice(deps, { id: parsed.data.id, actor: { id: viewer.id, side }, amountCents: amountOrThrow(parsed.data.amount) });
    refresh(parsed.data.id);
    return true as const;
  });
}

export async function acceptHomeworkPriceAction(side: Side, id: string): Promise<ActionResult<true>> {
  return runDataAction("homework.accept", async () => {
    const viewer = await requireRole(side);
    const parsed = uuidSchema.safeParse(id);
    if (!parsed.success) throw new AppError("NOT_FOUND", "Request not found.");
    const { core, deps } = await fb();
    await core.acceptPrice(deps, { id: parsed.data, actor: { id: viewer.id, side } });
    refresh(parsed.data);
    return true as const;
  });
}

export async function closeHomeworkAction(side: Side, id: string): Promise<ActionResult<true>> {
  return runDataAction("homework.close", async () => {
    const viewer = await requireRole(side);
    const parsed = uuidSchema.safeParse(id);
    if (!parsed.success) throw new AppError("NOT_FOUND", "Request not found.");
    const { core, deps } = await fb();
    await core.closeRequest(deps, { id: parsed.data, actor: { id: viewer.id, side } });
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
    const viewer = await requireRole("buyer");
    const parsed = paySchema.safeParse(input);
    if (!parsed.success) throw firstIssue(parsed.error);
    const { core, deps } = await fb();
    await core.reportPayment(deps, { id: parsed.data.id, buyerId: viewer.id, method: parsed.data.method, reference: parsed.data.reference, note: parsed.data.note });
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
    const viewer = await requireRole("admin");
    const parsed = paySchema.safeParse(input);
    if (!parsed.success) throw firstIssue(parsed.error);
    const { core, deps } = await fb();
    await core.confirmPayment(deps, { id: parsed.data.id, adminId: viewer.id, method: parsed.data.method, reference: parsed.data.reference, note: parsed.data.note });
    refresh(parsed.data.id);
    return true as const;
  });
}
