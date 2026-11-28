import type { StatusPresentation } from "@/components/ui/status-badge";
import type { Database } from "@/lib/supabase/database.types";

export const APPLICATION_STATUS: Record<
  Database["public"]["Enums"]["application_status"],
  StatusPresentation
> = {
  pending: { label: "Awaiting review", tone: "warning" },
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" },
  withdrawn: { label: "Withdrawn", tone: "neutral" },
};

export const SELLER_STATUS: Record<
  Database["public"]["Enums"]["seller_status"],
  StatusPresentation
> = {
  active: { label: "Active", tone: "success" },
  suspended: { label: "Suspended", tone: "danger" },
};

export const RATE_STATUS: Record<
  Database["public"]["Enums"]["rate_status"],
  StatusPresentation
> = {
  proposed: { label: "Awaiting approval", tone: "warning" },
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" },
  superseded: { label: "Replaced", tone: "neutral" },
};
