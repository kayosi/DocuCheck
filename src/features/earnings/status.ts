import type { StatusPresentation } from "@/components/ui/status-badge";
import type { Database } from "@/lib/supabase/database.types";

export const EARNING_STATUS: Record<
  Database["public"]["Enums"]["earning_status"],
  StatusPresentation
> = {
  pending: { label: "Pending", tone: "info" },
  held: { label: "On hold", tone: "warning" },
  payable: { label: "Ready for payout", tone: "success" },
  paid: { label: "Paid", tone: "success" },
  voided: { label: "Voided", tone: "neutral" },
};
