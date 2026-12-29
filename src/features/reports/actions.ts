"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireRole } from "@/features/auth/session";
import { backend } from "@/lib/backend";
import { cleanFilename } from "@/features/documents/rules";
import type { UploadTicket } from "@/features/documents/upload";
import { dispatchOutboxSoon } from "@/features/outbox/dispatch";
import type { UploadOutcome } from "@/features/uploads/process";
import type { ActionState } from "@/lib/action-state";
import { runDataAction, runFormAction, type ActionResult } from "@/lib/action";
import { AppError, unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

import { isReportKind, reportProblem, reportTypeFor } from "./rules";
import { submitReportsSchema } from "./schemas";
import { completeReportUpload, startReportUpload } from "./uploads";

import type { Route } from "next";

// Checker report actions. The database functions check the job is theirs.

const startSchema = z.object({
  orderId: uuidSchema,
  kind: z.string(),
  name: z.string().max(1000).transform(cleanFilename),
  size: z.number().int().nonnegative(),
});

export async function startReportUploadAction(input: {
  orderId: string;
  kind: string;
  name: string;
  size: number;
}): Promise<ActionResult<UploadTicket>> {
  return runDataAction("reports.start_upload", async () => {
    const viewer = await requireRole("seller");
    const parsed = startSchema.safeParse(input);
    if (!parsed.success || !isReportKind(parsed.data.kind)) {
      throw new AppError("VALIDATION", "Choose a file to upload.");
    }
    const { orderId, kind, name, size } = parsed.data;
    const problem = reportProblem(kind, name, size);
    if (problem) throw new AppError("VALIDATION", problem);
    if (backend() === "firebase") {
      const [{ registerReportUpload }, { reportDeps }] = await Promise.all([
        import("../orders-firebase/reports"),
        import("../orders-firebase/runtime"),
      ]);
      return registerReportUpload(reportDeps(), { sellerId: viewer.id, orderId, kind, filename: name, sizeBytes: size });
    }
    return startReportUpload({ orderId, kind, name, size, type: reportTypeFor(kind, name)! });
  });
}

export async function finishReportUploadAction(
  uploadId: string,
): Promise<ActionResult<UploadOutcome>> {
  return runDataAction("reports.finish_upload", async () => {
    const viewer = await requireRole("seller");
    const parsed = uuidSchema.safeParse(uploadId);
    if (!parsed.success) throw new AppError("NOT_FOUND", "Upload not found.");
    if (backend() === "firebase") {
      const [{ completeReportUpload: complete }, { reportDeps }, { getMalwareScanner, runScan }] = await Promise.all([
        import("../orders-firebase/reports"),
        import("../orders-firebase/runtime"),
        import("../documents/scanner"),
      ]);
      return complete(reportDeps(), viewer.id, parsed.data, (file) => runScan(getMalwareScanner(), file));
    }
    return completeReportUpload(viewer.id, parsed.data);
  });
}

const OUTCOME_PAGE: Record<string, string> = {
  delivered: "reports-delivered",
  corrected: "reports-corrected",
  awaiting_scan: "reports-waiting",
};

export async function submitReportsAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "reports.submit",
    schema: submitReportsSchema,
    formData,
    handler: async ({ orderId, note }) => {
      const viewer = await requireRole("seller");
      let outcome: string;
      if (backend() === "firebase") {
        const [{ submitReports }, { reportDeps }] = await Promise.all([
          import("../orders-firebase/reports"),
          import("../orders-firebase/runtime"),
        ]);
        outcome = await submitReports(reportDeps(), { sellerId: viewer.id, orderId, note });
      } else {
        const supabase = await createSupabaseServerClient();
        outcome = unwrap(
          "submit reports",
          await supabase.rpc("submit_reports", { p_order_id: orderId, p_note: note ?? undefined }),
        );
      }
      if (outcome === "reused_file") {
        throw new AppError(
          "CONFLICT",
          "One of these files was already used for another order. Upload the report for this document.",
        );
      }
      revalidatePath("/", "layout");
      dispatchOutboxSoon();
      redirect(`/seller/jobs/${orderId}?done=${OUTCOME_PAGE[outcome] ?? "reports-waiting"}` as Route);
    },
  });
}
