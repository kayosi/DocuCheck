import type { Database } from "@/lib/supabase/database.types";

export type ReportKind = Database["public"]["Enums"]["report_kind"];

export const REPORT_KIND_LABELS: Record<ReportKind, string> = {
  ai_report: "AI report",
  similarity_report: "Similarity report",
  screenshot: "Screenshot",
};

export const REPORT_KINDS = Object.keys(REPORT_KIND_LABELS) as ReportKind[];

/** What an order asks the checker to upload, in words, in a fixed order. */
export function requiredReportLabels(kinds: readonly string[], screenshot: boolean): string {
  return REPORT_KINDS.filter(
    (kind) => kinds.includes(kind) || (kind === "screenshot" && screenshot),
  )
    .map((kind) => REPORT_KIND_LABELS[kind])
    .join(", ");
}
