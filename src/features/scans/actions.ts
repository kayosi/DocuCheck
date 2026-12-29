"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireRole } from "@/features/auth/session";
import { backend } from "@/lib/backend";
import { dispatchOutboxSoon } from "@/features/outbox/dispatch";
import type { ActionState } from "@/lib/action-state";
import { runFormAction } from "@/lib/action";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

import type { Route } from "next";

const schema = z.object({
  kind: z.enum(["document", "report", "chat"]),
  itemId: uuidSchema,
  result: z.enum(["clean", "infected"], { error: "Choose the result of your scan" }),
  note: z
    .string({ error: "Give a note of at least 5 characters" })
    .trim()
    .min(5, "Give a note of at least 5 characters")
    .max(500, "Use 500 characters or fewer"),
});

/** Records the administrator's own scan while no automatic scanner is connected. */
export async function recordFileScanAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "scans.record",
    schema,
    formData,
    handler: async ({ kind, itemId, result, note }) => {
      const admin = await requireRole("admin");
      const clean = result === "clean";
      if (backend() === "firebase") {
        const [reports, chat, { reportDeps }] = await Promise.all([
          import("../orders-firebase/reports"),
          import("../orders-firebase/chat"),
          import("../orders-firebase/runtime"),
        ]);
        if (kind === "chat") await chat.adminRecordChatScan(reportDeps(), { adminId: admin.id, uploadId: itemId, clean, note });
        else if (kind === "document") await reports.adminRecordDocumentScan(reportDeps(), { adminId: admin.id, documentId: itemId, clean, note });
        else await reports.adminRecordReportScan(reportDeps(), { adminId: admin.id, uploadId: itemId, clean, note });
        revalidatePath("/", "layout");
        redirect("/admin/scans?done=scan-recorded" as Route);
      }
      const supabase = await createSupabaseServerClient();
      if (kind === "document") {
        unwrap(
          "record document scan",
          await supabase.rpc("admin_record_document_scan", {
            p_document_id: itemId,
            p_clean: clean,
            p_note: note,
          }),
        );
      } else if (kind === "report") {
        unwrap(
          "record report scan",
          await supabase.rpc("admin_record_report_scan", {
            p_upload_id: itemId,
            p_clean: clean,
            p_note: note,
          }),
        );
      } else {
        unwrap(
          "record chat scan",
          await supabase.rpc("admin_record_chat_scan", {
            p_upload_id: itemId,
            p_clean: clean,
            p_note: note,
          }),
        );
      }
      revalidatePath("/", "layout");
      dispatchOutboxSoon();
      redirect("/admin/scans?done=scan-recorded" as Route);
    },
  });
}
