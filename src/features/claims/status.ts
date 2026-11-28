import type { StatusPresentation } from "@/components/ui/status-badge";
import type { Database } from "@/lib/supabase/database.types";

type Enums = Database["public"]["Enums"];

export const CLAIM_STATUS: Record<Enums["claim_status"], StatusPresentation> = {
  open: { label: "Open", tone: "warning" },
  seller_responded: { label: "Checker responded", tone: "info" },
  upheld: { label: "Upheld", tone: "danger" },
  rejected: { label: "Rejected", tone: "neutral" },
  withdrawn: { label: "Withdrawn", tone: "neutral" },
};

export const CLAIM_SEVERITY: Record<Enums["claim_severity"], StatusPresentation> = {
  standard: { label: "Standard", tone: "neutral" },
  serious: { label: "Serious", tone: "danger" },
};

export const CLAIM_CATEGORY: Record<Enums["claim_category"], string> = {
  missing_report: "Missing report",
  incorrect_report: "Incorrect report",
  quality: "Quality",
  suspected_fake_report: "Suspected fake report",
  privacy_leak: "Privacy leak",
  other: "Other",
};
