// Report upload rules shared by the browser (early warnings) and the server
// (enforced). The database and the storage bucket apply the same limits.

export const REPORT_BUCKET = "reports";
export const REPORT_KINDS = ["ai_report", "similarity_report", "screenshot"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const REPORT_KIND_LABEL: Record<ReportKind, string> = {
  ai_report: "AI report",
  similarity_report: "Plagiarism report",
  screenshot: "Screenshot",
};

export const MAX_REPORT_BYTES = 25 * 1024 * 1024;
export const MAX_SCREENSHOT_BYTES = 10 * 1024 * 1024;

export const REPORT_ACCEPT: Record<ReportKind, string> = {
  ai_report: ".pdf,application/pdf",
  similarity_report: ".pdf,application/pdf",
  screenshot: ".png,.jpg,.jpeg,image/png,image/jpeg",
};

export type ReportMimeType = "application/pdf" | "image/png" | "image/jpeg";

export function reportTypeFor(kind: ReportKind, filename: string): ReportMimeType | null {
  const extension = /\.([a-z]+)$/i.exec(filename.trim())?.[1]?.toLowerCase();
  if (kind === "screenshot") {
    if (extension === "png") return "image/png";
    return extension === "jpg" || extension === "jpeg" ? "image/jpeg" : null;
  }
  return extension === "pdf" ? "application/pdf" : null;
}

export function reportProblem(kind: ReportKind, name: string, size: number): string | null {
  if (!reportTypeFor(kind, name)) {
    return kind === "screenshot" ? "Choose a PNG or JPEG image." : "Choose a PDF file.";
  }
  if (size === 0) return "That file is empty.";
  const limit = kind === "screenshot" ? MAX_SCREENSHOT_BYTES : MAX_REPORT_BYTES;
  if (size > limit) return `The file must be ${limit / (1024 * 1024)} MB or smaller.`;
  return null;
}

export function isReportKind(value: string): value is ReportKind {
  return (REPORT_KINDS as readonly string[]).includes(value);
}
