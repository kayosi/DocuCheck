import type { StatusPresentation } from "@/components/ui/status-badge";
import type { Database } from "@/lib/supabase/database.types";

export type PaymentStatus = Database["public"]["Enums"]["payment_status"];
export type CreditEntryType = Database["public"]["Enums"]["credit_entry_type"];

export const PAYMENT_STATUS: Record<PaymentStatus, StatusPresentation> = {
  pending: { label: "Being checked", tone: "warning" },
  verified: { label: "Confirmed", tone: "success" },
  mismatch: { label: "Does not match", tone: "danger" },
  rejected: { label: "Not accepted", tone: "neutral" },
};

export const CREDIT_ENTRY_LABELS: Record<CreditEntryType, string> = {
  cancellation_credit: "Cancelled order",
  order_spend: "Used on an order",
  cash_refund: "Cash refund",
  admin_adjustment: "Adjustment",
  payment_credit: "Payment turned into credit",
  subscription_spend: "Subscription",
};
