// The small shared pieces of the claims workflow: which claims are open, how a
// claim's history is recorded, and how a serious claim holds the checker's pay.
// Kept apart so that report delivery and the claims workflow can both use them.

import { newId } from "@/lib/store/keys";
import type { Found, Tx } from "@/lib/store/types";

export const OPEN_CLAIM = ["open", "seller_responded", "corrected", "escalated"];
/** Problems with the delivered work. While one is open the order is not completed. */
export const REPORT_CLAIM = ["missing_report", "incorrect_report", "quality", "suspected_fake_report", "other"];
/** Reported within the review window and answered by the checker first. */
export const STANDARD_CLAIM = ["missing_report", "incorrect_report", "quality", "other"];
export const RESPONSE_MINUTES = 30;
export const HOLD_REASON = "A serious claim on this order is under review";

export const CLAIM_LABEL: Record<string, string> = {
  missing_report: "Missing report", incorrect_report: "Incorrect report", quality: "Poor or unreadable report",
  suspected_fake_report: "Fake or edited report", privacy_leak: "Document leaked or shared", payment_problem: "Payment problem",
  cash_refund_demand: "Cash refund demand", system_fault: "Website fault", other: "Other problem with the reports",
};

type ClaimLike = { data: { status?: unknown; category?: unknown; severity?: unknown } };
export const isOpenClaim = (c: ClaimLike) => OPEN_CLAIM.includes(c.data.status as string);
export const hasOpenReportClaim = (claims: ClaimLike[]) => claims.some((c) => isOpenClaim(c) && REPORT_CLAIM.includes(c.data.category as string));
export const hasOpenSeriousClaim = (claims: ClaimLike[]) => claims.some((c) => isOpenClaim(c) && c.data.severity === "serious");

/** Appends to a claim's history. Events are never changed. */
export function claimEvent(
  tx: Tx, claimId: string, role: "buyer" | "seller" | "admin" | "system", actorId: string | null, event: string, note: string | null, at: string, n = 0,
): void {
  tx.create(`claims/${claimId}/events/${newId()}`, { actorRole: role, actorId: role === "system" ? null : actorId, event, note: note?.slice(0, 4000) ?? null, at, n });
}

/**
 * Holds a checker's earning while a serious claim is open on the order, and
 * releases it when none is. Only holds placed here are released here.
 */
export function holdWrites(tx: Tx, earning: Found | null, hold: boolean, at: string): void {
  if (!earning) return;
  const status = earning.data.status as string;
  if (hold && (status === "pending" || status === "payable")) tx.update(earning.path, { status: "held", holdReason: HOLD_REASON, updatedAt: at });
  else if (!hold && status === "held" && earning.data.holdReason === HOLD_REASON) tx.update(earning.path, { status: "payable", holdReason: null, updatedAt: at });
}
