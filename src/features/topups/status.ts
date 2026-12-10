import type { StatusPresentation } from "@/components/ui/status-badge";

export const TOPUP_STATUS: Record<"pending" | "credited" | "rejected", StatusPresentation> = {
  pending: { label: "Waiting for check", tone: "info" },
  credited: { label: "Credit added", tone: "success" },
  rejected: { label: "Not confirmed", tone: "danger" },
};
