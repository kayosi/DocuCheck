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
};

export function DoneNotice({ done }: { done: string | string[] | undefined }) {
  if (typeof done !== "string" || !Object.hasOwn(MESSAGES, done)) return null;
  return <Alert tone="success">{MESSAGES[done]}</Alert>;
}
