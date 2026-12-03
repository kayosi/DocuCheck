import type { StatusPresentation } from "@/components/ui/status-badge";
import type { Database } from "@/lib/supabase/database.types";

type Enums = Database["public"]["Enums"];

export const CLAIM_STATUS: Record<Enums["claim_status"], StatusPresentation> = {
  open: { label: "Waiting for the checker", tone: "warning" },
  seller_responded: { label: "Checker disagrees", tone: "info" },
  corrected: { label: "Corrected reports sent", tone: "info" },
  escalated: { label: "With the administrator", tone: "danger" },
  upheld: { label: "Upheld", tone: "danger" },
  rejected: { label: "Rejected", tone: "neutral" },
  resolved: { label: "Resolved", tone: "success" },
  withdrawn: { label: "Withdrawn", tone: "neutral" },
};

/** Claims that still need somebody to act. */
export const OPEN_CLAIM_STATUSES = ["open", "seller_responded", "corrected", "escalated"] as const;

export const CLAIM_SEVERITY: Record<Enums["claim_severity"], StatusPresentation> = {
  standard: { label: "Standard", tone: "neutral" },
  serious: { label: "Serious", tone: "danger" },
};

export const CLAIM_CATEGORY: Record<Enums["claim_category"], string> = {
  missing_report: "A report is missing",
  incorrect_report: "A report is incorrect",
  quality: "The report is incomplete or unclear",
  suspected_fake_report: "Suspected fake or edited report",
  privacy_leak: "My document was leaked or shared",
  other: "Another problem with the reports",
  payment_problem: "Payment problem",
  cash_refund_demand: "Cash refund request",
  system_fault: "System fault",
};

/** What a buyer can report on an order that has been delivered. */
export const ORDER_CLAIM_CATEGORIES = [
  "missing_report",
  "incorrect_report",
  "quality",
  "other",
  "suspected_fake_report",
  "privacy_leak",
] as const satisfies readonly Enums["claim_category"][];

/** Reported from the help page, with or without an order. */
export const HELP_CLAIM_CATEGORIES = [
  "payment_problem",
  "cash_refund_demand",
  "privacy_leak",
] as const satisfies readonly Enums["claim_category"][];

/** Reported within 30 minutes and answered by the checker first. */
export const STANDARD_CATEGORIES = ["missing_report", "incorrect_report", "quality", "other"];

export const isStandardCategory = (category: string) => STANDARD_CATEGORIES.includes(category);
