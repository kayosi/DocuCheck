"use server";

import { z } from "zod";

import { requireRole } from "@/features/auth/session";
import { backend } from "@/lib/backend";
import { runDataAction, type ActionResult } from "@/lib/action";
import { AppError } from "@/lib/errors";
import { uuidSchema } from "@/lib/validation";

import { cleanFilename, documentTypeFor, fileProblem } from "./rules";
import { completeUpload, startUpload, type UploadOutcome, type UploadTicket } from "./upload";

// Called by the upload control. File contents go straight to storage, so these
// receive only a name, a size and an identifier.

const startSchema = z.object({
  name: z.string().max(1000).transform(cleanFilename).pipe(z.string().min(1)),
  size: z.number().int().nonnegative(),
});

export async function startUploadAction(input: {
  name: string;
  size: number;
}): Promise<ActionResult<UploadTicket>> {
  return runDataAction("documents.start_upload", async () => {
    const viewer = await requireRole("buyer");
    const parsed = startSchema.safeParse(input);
    if (!parsed.success) throw new AppError("VALIDATION", "Choose a PDF or Word (.docx) file.");
    const { name, size } = parsed.data;
    const problem = fileProblem(name, size);
    if (problem) throw new AppError("VALIDATION", problem);
    if (backend() === "firebase") {
      const [{ registerUpload }, { documentDeps }] = await Promise.all([
        import("../documents-firebase/service"),
        import("../orders-firebase/runtime"),
      ]);
      return registerUpload(documentDeps(), { buyerId: viewer.id, filename: name, sizeBytes: size });
    }
    return startUpload({ name, size, type: documentTypeFor(name)! });
  });
}

export async function finishUploadAction(
  uploadId: string,
): Promise<ActionResult<UploadOutcome>> {
  return runDataAction("documents.finish_upload", async () => {
    const viewer = await requireRole("buyer");
    const parsed = uuidSchema.safeParse(uploadId);
    if (!parsed.success) throw new AppError("NOT_FOUND", "Upload not found.");
    if (backend() === "firebase") {
      const [{ completeUpload: complete }, { documentDeps }, { getMalwareScanner, runScan }] = await Promise.all([
        import("../documents-firebase/service"),
        import("../orders-firebase/runtime"),
        import("./scanner"),
      ]);
      return complete(documentDeps(), viewer.id, parsed.data, (file) => runScan(getMalwareScanner(), file));
    }
    return completeUpload(viewer.id, parsed.data);
  });
}
