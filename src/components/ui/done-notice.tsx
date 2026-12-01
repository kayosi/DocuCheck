import { Alert } from "@/components/ui/alert";

/** Fixed messages only: the address bar never supplies text to show. */
const MESSAGES: Record<string, string> = {
  submitted: "Your application has been sent.",
  withdrawn: "Your application has been withdrawn.",
  approved: "Application approved. Review the proposed rates below.",
  rejected: "Application rejected.",
  "rate-approved": "Rate approved.",
  "rate-rejected": "Rate rejected.",
  suspended: "Checker suspended.",
  reinstated: "Checker reinstated.",
  placed: "Order placed.",
  cancelled: "Order cancelled.",
  "price-withdrawn": "Price withdrawn. It is no longer offered on new orders.",
  "method-removed": "Payment method removed. Buyers no longer see it.",
  "payment-submitted": "Transaction ID received. The result is shown below.",
  "payment-withdrawn": "Transaction ID withdrawn. Enter the correct one.",
  "credit-applied": "Website credit applied to this order.",
  "payment-released": "Payment confirmed. The order is now open to checkers.",
  "payment-settled": "Payment confirmed. The order is now paid.",
  "payment-late":
    "Payment confirmed after the deadline: the order was cancelled and the buyer credited.",
  "payment-mismatch": "Recorded as a mismatch. Nothing was unlocked.",
  "payment-used": "That transaction had already been used. The payment was not accepted.",
  "payment-rejected": "Payment rejected. The buyer can see your reason.",
  "mismatch-closed": "Mismatch closed. No credit was given.",
  "record-credited": "Website credit added.",
  "credit-adjusted": "Credit adjusted.",
  "refund-recorded": "Cash refund recorded and removed from the buyer's credit.",
  "order-cancelled": "Order cancelled. Anything paid is now the buyer's credit.",
  booked: "Job booked. Upload the reports before the time below.",
  released: "Checker released. The order is back in the pool.",
  "scan-clean": "Scan recorded. The file can now be booked.",
  "scan-infected":
    "Recorded as unsafe. No checker will receive this file. Cancel the order to return the buyer's money.",
};

export function DoneNotice({ done }: { done: string | string[] | undefined }) {
  if (typeof done !== "string" || !Object.hasOwn(MESSAGES, done)) return null;
  return <Alert tone="success">{MESSAGES[done]}</Alert>;
}
