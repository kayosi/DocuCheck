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
  "reports-delivered": "Reports submitted and delivered to the buyer.",
  "reports-waiting": "Reports submitted. The buyer receives them once every file passes the security check.",
  "reports-corrected": "Corrected reports delivered. The buyer has 30 minutes to check them.",
  "claim-answered": "Your answer was sent.",
  "problem-reported": "Your report was sent. The checker has 30 minutes to correct it or disagree.",
  "problem-closed": "Thank you. The report is closed.",
  "problem-escalated": "Sent to the administrator, who will write to you.",
  "help-sent": "Sent to the administrator, who will write to you.",
  "pay-later": "Sent to checkers. Payment is due within one hour after your reports are delivered.",
  "claim-reject": "Claim rejected. The order was completed if nothing else was open.",
  "claim-refund": "Claim upheld and the order refunded as website credit.",
  "claim-uphold": "Claim upheld.",
  "claim-send_back": "Sent back to the checker for another correction.",
  "claim-close": "Case closed.",
  "scan-recorded": "Scan recorded.",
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
