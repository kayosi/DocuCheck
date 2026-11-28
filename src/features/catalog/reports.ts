import type { Database } from "@/lib/supabase/database.types";

export type ReportKind = Database["public"]["Enums"]["report_kind"];

export const REPORT_KIND_LABELS: Record<ReportKind, string> = {
  ai_report: "AI report",
  similarity_report: "Similarity report",
  screenshot: "Screenshot",
};

export const REPORT_KINDS = Object.keys(REPORT_KIND_LABELS) as ReportKind[];
