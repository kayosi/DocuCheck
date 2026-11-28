"use server";

import { unstable_rethrow } from "next/navigation";
import { z } from "zod";

import { requireRole } from "@/features/auth/session";
import { AppError, publicMessageFor } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { uuidSchema } from "@/lib/validation";

import { cleanFilename, documentTypeFor, fileProblem } from "./rules";
import { completeUpload, startUpload, type UploadOutcome, type UploadTicket } from "./upload";

// Called by the upload control. File contents go straight to storage, so these
// receive only a name, a size and an identifier.

export type ActionResult<T> = { ok: true; data: T } | { ok: false; message: string };

const startSchema = z.object({
  name: z.string().max(1000).transform(cleanFilename).pipe(z.string().min(1)),
  size: z.number().int().nonnegative(),
});

async function attempt<T>(name: string, run: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await run() };
  } catch (error) {
    unstable_rethrow(error);
    const expected = error instanceof AppError && error.code !== "INTERNAL";
    logger[expected ? "warn" : "error"](`Action failed: ${name}`, { error });
    return { ok: false, message: publicMessageFor(error) };
  }
}

export async function startUploadAction(input: {
  name: string;
  size: number;
}): Promise<ActionResult<UploadTicket>> {
  return attempt("documents.start_upload", async () => {
    await requireRole("buyer");
    const parsed = startSchema.safeParse(input);
    if (!parsed.success) throw new AppError("VALIDATION", "Choose a PDF or Word (.docx) file.");
    const { name, size } = parsed.data;
    const problem = fileProblem(name, size);
    if (problem) throw new AppError("VALIDATION", problem);
    return startUpload({ name, size, type: documentTypeFor(name)! });
  });
}

export async function finishUploadAction(
  uploadId: string,
): Promise<ActionResult<UploadOutcome>> {
  return attempt("documents.finish_upload", async () => {
    const viewer = await requireRole("buyer");
    const parsed = uuidSchema.safeParse(uploadId);
    if (!parsed.success) throw new AppError("NOT_FOUND", "Upload not found.");
    return completeUpload(viewer.id, parsed.data);
  });
}
