// Claims on the Store: how a buyer reports a problem, how a checker answers, and how
// the administrator decides. Ports of open_claim, close_claim_as_buyer,
// reject_correction, respond_to_claim, admin_resolve_claim, escalate_claim,
// open_system_case, the delivered-order deadlines, and the claim views of
// 20261201000400_claim_workflow.sql.
//
// Reads come before writes in every transaction. Nothing here shows the buyer the
// checker's rate or the checker the buyer's price or identity.

import { contactProblem } from "@/lib/contact-filter";
import { AppError } from "@/lib/errors";
import { writeAudit } from "@/lib/store/audit";
import { newId } from "@/lib/store/keys";
import type { Doc, Found, Store, Tx } from "@/lib/store/types";

import {
  CLAIM_LABEL, claimEvent, hasOpenReportClaim, hasOpenSeriousClaim, holdWrites, isOpenClaim, OPEN_CLAIM, RESPONSE_MINUTES, STANDARD_CLAIM,
} from "./claim-core";
import { iso, kes, ms, nairobiTime, notify, notifyAdmins, prepareCancel, ref, type Deps } from "./engine";
import { prepareCompleteOrder } from "./reports";

const MINUTE = 60_000;
const DAY = 86_400_000;
const invalid = (message: string) => new AppError("VALIDATION", message);
const conflict = (message: string) => new AppError("CONFLICT", message);
const notFound = (message: string) => new AppError("NOT_FOUND", message);
const idOf = (path: string) => path.split("/").at(-1)!;

export const BUYER_CATEGORIES = ["missing_report", "incorrect_report", "quality", "other", "suspected_fake_report", "privacy_leak", "payment_problem", "cash_refund_demand"];
const NO_SELLER = ["payment_problem", "cash_refund_demand"];

// ---------------------------------------------------------------------------
// Shared writes
// ---------------------------------------------------------------------------
/** A checker is suspended while a serious claim about their work is investigated. */
function suspendPending(tx: Tx, seller: Doc | null, sellerId: string, orderNumber: unknown, orderId: string, at: string): void {
  if (!seller || seller.status !== "active") return;
  tx.update(`sellers/${sellerId}`, { status: "suspended", suspendedAt: at, suspensionReason: `Suspended while a serious claim about ${ref(orderNumber)} is investigated.` });
  writeAudit(tx, { actorId: null, action: "seller.suspended_pending_claim", entityType: "seller_profiles", entityId: sellerId, details: { orderId }, at });
  notify(tx, sellerId, "account.suspended", "Your checker account is suspended",
    `A serious claim about ${ref(orderNumber)} is being investigated. The administrator will contact you.`, `claim-suspended:${sellerId}:${orderId}`, at);
}

type Escalation = { claimId: string; claim: Doc; orderNumber: unknown; role: "buyer" | "seller" | "admin" | "system"; actorId: string | null; note: string | null };
/** Sends a claim to the administrator as a serious matter. The caller has read everything. */
function escalateWrites(tx: Tx, e: Escalation, at: string): Doc {
  const next = { status: "escalated", severity: "serious" };
  tx.update(`claims/${e.claimId}`, next);
  claimEvent(tx, e.claimId, e.role, e.actorId, "Sent to the administrator", e.note, at, 0);
  notifyAdmins(tx, "claim.escalated", `Claim needs a decision: ${CLAIM_LABEL[e.claim.category as string] ?? "Claim"}${e.orderNumber ? ` on ${ref(e.orderNumber)}` : ""}`,
    e.note ?? "Open the claim to decide.", `claim-escalated:${e.claimId}:${at}`, at);
  return { ...e.claim, ...next };
}

const afterClaims = (all: Found[], claimId: string, patch: Doc): Found[] =>
  all.map((c) => (idOf(c.path) === claimId ? { path: c.path, data: { ...c.data, ...patch } } : c));

// ---------------------------------------------------------------------------
// Buyer
// ---------------------------------------------------------------------------
export async function openClaim(
  deps: Deps, input: { buyerId: string; category: string; description: string; orderId?: string | null },
): Promise<string> {
  const description = input.description.trim();
  const category = input.category;
  if (!BUYER_CATEGORIES.includes(category)) throw invalid("Choose what the problem is about");
  if (description.length < 10 || description.length > 2000) throw invalid("Describe the problem in 10 to 2000 characters");
  const standard = STANDARD_CLAIM.includes(category);
  const claimId = newId();

  await deps.store.transaction(async (tx) => {
    const now = deps.now();
    const at = now.toISOString();
    const recent = await tx.query({ collection: "claims", where: [["buyerId", input.buyerId]], orderBy: ["openedAt", "desc"], limit: 10 });
    if (recent.filter((c) => now.getTime() - ms(c.data.openedAt) < DAY).length >= 10) {
      throw new AppError("RATE_LIMITED", "Too many reports today. Wait or contact the administrator");
    }

    if (NO_SELLER.includes(category)) {
      let number: unknown = null;
      if (input.orderId) {
        const order = await tx.get(`orders/${input.orderId}`);
        if (!order || order.buyerId !== input.buyerId) throw notFound("Order not found");
        number = order.orderNumber;
      }
      const same = recent.length < 10 ? recent : await tx.query({ collection: "claims", where: [["buyerId", input.buyerId], ["category", category]], limit: 50 });
      if (same.some((c) => c.data.category === category && (c.data.orderId ?? null) === (input.orderId ?? null) && c.data.source === "buyer" && isOpenClaim(c))) {
        throw conflict("You already have an open report of this kind");
      }
      tx.create(`claims/${claimId}`, {
        orderId: input.orderId ?? null, buyerId: input.buyerId, sellerId: null, category, severity: "serious", status: "escalated", description,
        source: "buyer", referenceKey: null, sellerResponse: null, sellerAction: null, sellerResponseDueAt: null, sellerRespondedAt: null,
        resolutionNote: null, resolvedBy: null, resolvedAt: null, openedAt: at,
      });
      claimEvent(tx, claimId, "buyer", input.buyerId, "Reported", null, at);
      notifyAdmins(tx, "claim.opened", `${CLAIM_LABEL[category]}${number ? ` on ${ref(number)}` : ""}`, description.slice(0, 500), `claim-opened:${claimId}`, at);
      return;
    }

    if (!input.orderId) throw invalid("Choose the order this is about");
    const [order, assignments, claims, earning] = await Promise.all([
      tx.get(`orders/${input.orderId}`),
      tx.query({ collection: "assignments", where: [["orderId", input.orderId]], limit: 50 }),
      tx.query({ collection: "claims", where: [["orderId", input.orderId]], limit: 100 }),
      tx.get(`sellerEarnings/${input.orderId}`),
    ]);
    // The checker who held the file, however the order stands now.
    const held = [...assignments].sort((a, b) => Number(b.data.releasedAt === null) - Number(a.data.releasedAt === null) || String(b.data.createdAt).localeCompare(String(a.data.createdAt)))[0];
    if (!order || order.buyerId !== input.buyerId || !held) throw notFound("Order not found");
    const sellerId = held.data.sellerId as string;
    const seller = await tx.get(`sellers/${sellerId}`);
    const earningFound: Found | null = earning ? { path: `sellerEarnings/${input.orderId}`, data: earning } : null;

    if (standard) {
      const problem = contactProblem(description);
      if (problem) throw invalid(`Remove ${problem} from your description`);
      if (order.status !== "delivered" || !order.reviewEndsAt || ms(order.reviewEndsAt) < now.getTime() || order.assignedSellerId !== sellerId) {
        throw conflict("The time to report a problem with these reports has ended. Contact the administrator");
      }
    } else if (category === "suspected_fake_report") {
      if (!["delivered", "completed"].includes(order.status as string) || ms(order.deliveredAt) < now.getTime() - 30 * DAY || order.assignedSellerId !== sellerId) {
        throw conflict("This order has no recent reports to report");
      }
    }
    const open = claims.filter(isOpenClaim);
    if (open.some((c) => c.data.category === category && c.data.source === "buyer") || (standard && open.some((c) => STANDARD_CLAIM.includes(c.data.category as string)))) {
      throw conflict("You already have an open report of this kind for this order");
    }

    const due = standard ? iso(now.getTime() + RESPONSE_MINUTES * MINUTE) : null;
    tx.create(`claims/${claimId}`, {
      orderId: input.orderId, buyerId: input.buyerId, sellerId, category, severity: standard ? "standard" : "serious", status: standard ? "open" : "escalated",
      description, source: "buyer", referenceKey: null, sellerResponse: null, sellerAction: null, sellerResponseDueAt: due, sellerRespondedAt: null,
      resolutionNote: null, resolvedBy: null, resolvedAt: null, openedAt: at,
    });
    claimEvent(tx, claimId, "buyer", input.buyerId, "Reported", null, at);
    const reference = ref(order.orderNumber);
    if (standard) {
      notify(tx, sellerId, "claim.opened", `The buyer reported a problem with ${reference}`, `Send corrected reports or disagree by ${nairobiTime(due!)}.`, `claim-opened:${claimId}`, at);
      notify(tx, input.buyerId, "claim.opened", `Your report about ${reference} was sent`, `The checker has ${RESPONSE_MINUTES} minutes to correct it or disagree.`, `claim-opened-buyer:${claimId}`, at);
    } else {
      suspendPending(tx, seller, sellerId, order.orderNumber, input.orderId, at);
      holdWrites(tx, earningFound, true, at);
      notifyAdmins(tx, "claim.opened", `${CLAIM_LABEL[category]} on ${reference}`, description.slice(0, 500), `claim-opened:${claimId}`, at);
      notify(tx, input.buyerId, "claim.opened", `Your report about ${reference} was sent`, "The administrator will investigate and write to you.", `claim-opened-buyer:${claimId}`, at);
    }
  });
  return claimId;
}

async function readClaimContext(tx: Tx, claimId: string) {
  const claim = await tx.get(`claims/${claimId}`);
  if (!claim) return null;
  const orderId = (claim.orderId as string | null) ?? null;
  const [order, all, earning, assignments] = await Promise.all([
    orderId ? tx.get(`orders/${orderId}`) : Promise.resolve(null),
    orderId ? tx.query({ collection: "claims", where: [["orderId", orderId]], limit: 100 }) : Promise.resolve([] as Found[]),
    orderId ? tx.get(`sellerEarnings/${orderId}`) : Promise.resolve(null),
    orderId ? tx.query({ collection: "assignments", where: [["orderId", orderId], ["releasedAt", null]], limit: 1 }) : Promise.resolve([] as Found[]),
  ]);
  return {
    claim, orderId, order, all, assignment: assignments[0] ?? null,
    earning: earning && orderId ? ({ path: `sellerEarnings/${orderId}`, data: earning } as Found) : null,
  };
}

/** The buyer is satisfied with the corrected reports, or withdraws the report. */
export async function closeClaimAsBuyer(deps: Deps, input: { buyerId: string; claimId: string }): Promise<void> {
  await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const ctx = await readClaimContext(tx, input.claimId);
    if (!ctx || ctx.claim.buyerId !== input.buyerId || !ctx.claim.sellerId) throw notFound("Claim not found");
    const { claim, orderId, order, all, assignment, earning } = ctx;
    if (!STANDARD_CLAIM.includes(claim.category as string) || !["open", "corrected"].includes(claim.status as string)) throw conflict("This report cannot be closed here");
    const corrected = claim.status === "corrected";
    const patch = {
      status: corrected ? "resolved" : "withdrawn", resolvedAt: at, resolvedBy: input.buyerId,
      resolutionNote: corrected ? "The buyer accepted the corrected reports" : "The buyer withdrew the report",
    };
    const after = afterClaims(all, input.claimId, patch);
    tx.update(`claims/${input.claimId}`, patch);
    claimEvent(tx, input.claimId, "buyer", input.buyerId, "Closed by the buyer", null, at);
    if (order && order.status === "delivered" && !hasOpenReportClaim(after)) {
      prepareCompleteOrder(tx, orderId!, order, assignment, hasOpenSeriousClaim(after), "The buyer closed the report", at).apply();
    } else {
      holdWrites(tx, earning, hasOpenSeriousClaim(after), at);
    }
  });
}

/** The corrected reports did not fix it. The administrator decides. */
export async function rejectCorrection(deps: Deps, input: { buyerId: string; claimId: string; note: string }): Promise<void> {
  const note = input.note.trim();
  if (note.length < 10 || note.length > 1000) throw invalid("Describe what is still wrong in 10 to 1000 characters");
  await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const ctx = await readClaimContext(tx, input.claimId);
    if (!ctx || ctx.claim.buyerId !== input.buyerId || !ctx.claim.sellerId) throw notFound("Claim not found");
    const { claim, order, earning } = ctx;
    if (claim.status !== "corrected" || !order || ms(order.reviewEndsAt) < ms(at)) throw conflict("The time to answer has ended");
    escalateWrites(tx, { claimId: input.claimId, claim, orderNumber: order.orderNumber, role: "buyer", actorId: input.buyerId, note }, at);
    holdWrites(tx, earning, true, at);
  });
}

// ---------------------------------------------------------------------------
// Checker
// ---------------------------------------------------------------------------
/** The checker disagrees with a complaint, or adds a statement to a serious one. */
export async function respondToClaim(deps: Deps, input: { sellerId: string; claimId: string; note: string }): Promise<void> {
  const note = input.note.trim();
  if (note.length < 5 || note.length > 1000) throw invalid("Give a reason between 5 and 1000 characters");
  const problem = contactProblem(note);
  if (problem) throw invalid(`Remove ${problem} from your answer`);
  await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const ctx = await readClaimContext(tx, input.claimId);
    if (!ctx || ctx.claim.sellerId !== input.sellerId) throw notFound("Claim not found");
    const { claim, order, earning } = ctx;
    const number = order?.orderNumber;
    if (STANDARD_CLAIM.includes(claim.category as string) && claim.status === "open" && !claim.sellerAction && ms(claim.sellerResponseDueAt) > ms(at)) {
      tx.update(`claims/${input.claimId}`, { status: "seller_responded", severity: "serious", sellerAction: "disagreed", sellerResponse: note, sellerRespondedAt: at });
      claimEvent(tx, input.claimId, "seller", input.sellerId, "Disagreed with the report", note, at);
      holdWrites(tx, earning, true, at);
      notifyAdmins(tx, "claim.disagreed", `Checker disagrees with a complaint on ${ref(number)}`, note.slice(0, 500), `claim-disagreed:${input.claimId}:${at}`, at);
      notify(tx, claim.buyerId as string, "claim.disagreed", `The checker disagrees about ${ref(number)}`, "The administrator will review both sides and write to you.", `claim-disagreed-buyer:${input.claimId}:${at}`, at);
    } else if (claim.status === "escalated" && !claim.sellerAction) {
      tx.update(`claims/${input.claimId}`, { sellerAction: "disagreed", sellerResponse: note, sellerRespondedAt: at });
      claimEvent(tx, input.claimId, "seller", input.sellerId, "Sent a statement", note, at);
      notifyAdmins(tx, "claim.statement", `Checker statement on ${ref(number)}`, note.slice(0, 500), `claim-statement:${input.claimId}:${at}`, at);
    } else {
      throw conflict("This claim is not waiting for your answer");
    }
  });
}

// ---------------------------------------------------------------------------
// Administrator
// ---------------------------------------------------------------------------
export type ResolveAction = "reject" | "refund" | "uphold" | "send_back" | "close";

export async function adminResolveClaim(deps: Deps, input: { adminId: string; claimId: string; action: string; note: string }): Promise<void> {
  const note = input.note.trim();
  if (note.length < 5 || note.length > 1000) throw invalid("Give a reason between 5 and 1000 characters");
  const action = input.action as ResolveAction;
  if (!["reject", "refund", "uphold", "send_back", "close"].includes(action)) throw invalid("Choose a decision");
  await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const ctx = await readClaimContext(tx, input.claimId);
    if (!ctx) throw notFound("Claim not found");
    const { claim, orderId, order, all, assignment, earning } = ctx;
    if (!OPEN_CLAIM.includes(claim.status as string)) throw conflict("This claim is already closed");
    const sellerId = (claim.sellerId as string | null) ?? null;
    const seller = sellerId ? await tx.get(`sellers/${sellerId}`) : null;
    const pending = action === "refund" && orderId ? await tx.query({ collection: "payments", where: [["orderId", orderId], ["status", "pending"]], limit: 1 }) : [];
    const category = claim.category as string;
    const standard = STANDARD_CLAIM.includes(category);

    let patch: Doc;
    let label: string;
    let cancel: Awaited<ReturnType<typeof prepareCancel>> | null = null;
    const resolved = (status: string): Doc => ({ status, resolvedBy: input.adminId, resolvedAt: at, resolutionNote: note });

    if (action === "close") {
      if (sellerId) throw conflict("Use reject, refund or uphold for a checker's claim");
      patch = resolved("resolved");
      label = "Closed";
    } else if (action === "reject") {
      if (!sellerId) throw conflict("Close this claim instead");
      patch = resolved("rejected");
      label = "Rejected";
    } else if (action === "send_back") {
      if (!standard || order?.status !== "delivered" || seller?.status !== "active") throw conflict("The checker cannot be asked to correct this one");
      patch = { status: "open", severity: "standard", sellerAction: null, sellerRespondedAt: null, sellerResponseDueAt: iso(ms(at) + RESPONSE_MINUTES * MINUTE) };
      label = "Sent back to the checker";
    } else if (action === "refund") {
      if (!orderId || !sellerId || !order) throw conflict("Refund applies to a claim about an order");
      if (!["available", "assigned", "delivered"].includes(order.status as string)) throw conflict(`This order is ${order.status}. Use uphold, then adjust the buyer's credit`);
      if (pending.length > 0) throw conflict("Verify or reject the pending payment first");
      patch = resolved("upheld");
      cancel = await prepareCancel(tx, orderId, order, "Refunded after a claim", at, input.adminId, { releaseActiveAssignment: true });
      label = cancel.credited > 0 ? `Upheld. ${kes(cancel.credited)} was added to the buyer's credit` : "Upheld. Nothing was owed by the buyer";
    } else {
      if (!sellerId) throw conflict("Close this claim instead");
      if (order?.status === "delivered") throw conflict("Choose refund or send back for an order that is still delivered");
      patch = resolved("upheld");
      label = "Upheld";
    }

    const after = afterClaims(all, input.claimId, patch);
    const completing = action === "reject" && !!order && order.status === "delivered" && !hasOpenReportClaim(after);

    // ---- writes ----
    tx.update(`claims/${input.claimId}`, patch);
    cancel?.apply();
    claimEvent(tx, input.claimId, "admin", input.adminId, label, note, at);
    writeAudit(tx, { actorId: input.adminId, action: "claim.resolved", entityType: "claims", entityId: input.claimId, details: { action, category, note }, at });
    if (action === "uphold" && earning && ["pending", "payable", "held"].includes(earning.data.status as string)) {
      // An earning not yet paid out is not owed for work found at fault.
      tx.update(earning.path, { status: "voided", holdReason: null, updatedAt: at });
    } else if (completing) {
      prepareCompleteOrder(tx, orderId!, order!, assignment, hasOpenSeriousClaim(after), "The claim was rejected", at).apply();
    } else if (orderId) {
      holdWrites(tx, earning, hasOpenSeriousClaim(after), at);
    }

    const number = order?.orderNumber;
    if (claim.buyerId) {
      notify(tx, claim.buyerId as string, "claim.resolved", `Your report${number ? ` about ${ref(number)}` : ""} has a decision`, `${label}. ${note}`, `claim-resolved-buyer:${input.claimId}:${action}:${at}`, at);
    }
    if (sellerId && !NO_SELLER.includes(category)) {
      notify(tx, sellerId, "claim.resolved", `A claim on ${ref(number)} has a decision`, `${label.split(".")[0]}. ${note}`, `claim-resolved-seller:${input.claimId}:${action}:${at}`, at);
    }
  });
}

// ---------------------------------------------------------------------------
// Cases the system opens itself
// ---------------------------------------------------------------------------
/** An unmatched payment, a failing channel. One open case per key. Returns null when one is already open. */
export async function openSystemCase(
  deps: Deps, input: { category: string; buyerId?: string | null; orderId?: string | null; key: string; description: string },
): Promise<string | null> {
  const claimId = newId();
  const made = await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const same = await tx.query({ collection: "claims", where: [["referenceKey", input.key]], limit: 20 });
    if (same.some(isOpenClaim)) return false;
    tx.create(`claims/${claimId}`, {
      orderId: input.orderId ?? null, buyerId: input.buyerId ?? null, sellerId: null, category: input.category, severity: "serious", status: "escalated",
      description: input.description.slice(0, 4000), source: "system", referenceKey: input.key, sellerResponse: null, sellerAction: null,
      sellerResponseDueAt: null, sellerRespondedAt: null, resolutionNote: null, resolvedBy: null, resolvedAt: null, openedAt: at,
    });
    claimEvent(tx, claimId, "system", null, "Opened automatically", null, at);
    notifyAdmins(tx, "claim.system", `Needs attention: ${CLAIM_LABEL[input.category] ?? "Case"}`, input.description.slice(0, 500), `claim-system:${claimId}`, at);
    return true;
  });
  return made ? claimId : null;
}

/** For the server to report a fault it cannot fix itself. The same fault is raised once an hour at most. */
export async function recordSystemFault(deps: Deps, key: string, summary: string): Promise<boolean> {
  if (!/^[a-z0-9:_.-]{3,100}$/.test(key)) throw invalid("Invalid fault key");
  const reference = `fault:${key}`;
  const recent = await deps.store.query({ collection: "claims", where: [["referenceKey", reference]], limit: 20 });
  const now = deps.now().getTime();
  if (recent.some((c) => isOpenClaim(c) || (c.data.resolvedAt && now - ms(c.data.resolvedAt) < 3_600_000))) return false;
  return (await openSystemCase(deps, { category: "system_fault", key: reference, description: summary.trim().slice(0, 500) || "A fault was reported by the server." })) !== null;
}

// ---------------------------------------------------------------------------
// Deadlines on a delivered order
// ---------------------------------------------------------------------------
/** Order ids that have a claim the checker did not answer in time. */
export async function ordersWithLateClaims(store: Store, now: number, limit = 100): Promise<string[]> {
  const open = await store.query({ collection: "claims", where: [["status", "open"]], orderBy: ["openedAt", "asc"], limit });
  return open.filter((c) => !c.data.sellerAction && c.data.orderId && ms(c.data.sellerResponseDueAt) <= now).map((c) => c.data.orderId as string);
}

/**
 * A delivered order's deadlines: a claim the checker did not answer goes to the
 * administrator; when the buyer's review time ends, corrected reports that were not
 * contested close, and the order completes unless a report claim is still open.
 */
export async function processReviewEnd(deps: Deps, orderId: string): Promise<"completed" | "escalated" | "nothing"> {
  return deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const order = await tx.get(`orders/${orderId}`);
    if (!order || order.status !== "delivered") return "nothing";
    const [claims, earning, assignments] = await Promise.all([
      tx.query({ collection: "claims", where: [["orderId", orderId]], limit: 100 }),
      tx.get(`sellerEarnings/${orderId}`),
      tx.query({ collection: "assignments", where: [["orderId", orderId], ["releasedAt", null]], limit: 1 }),
    ]);
    const earningFound: Found | null = earning ? { path: `sellerEarnings/${orderId}`, data: earning } : null;
    let after = claims;
    let outcome: "completed" | "escalated" | "nothing" = "nothing";

    for (const late of claims.filter((c) => c.data.status === "open" && !c.data.sellerAction && c.data.sellerId && ms(c.data.sellerResponseDueAt) <= ms(at))) {
      const id = idOf(late.path);
      const next = escalateWrites(tx, { claimId: id, claim: late.data, orderNumber: order.orderNumber, role: "system", actorId: null, note: "The checker did not answer in time" }, at);
      after = afterClaims(after, id, next);
      outcome = "escalated";
    }
    if (ms(order.reviewEndsAt) <= ms(at)) {
      for (const c of after.filter((x) => x.data.status === "corrected")) {
        const id = idOf(c.path);
        const patch = { status: "resolved", resolvedAt: at, resolutionNote: "The corrected reports were not contested" };
        tx.update(c.path, patch);
        claimEvent(tx, id, "system", null, "Closed: correction not contested", null, at);
        after = afterClaims(after, id, patch);
      }
      if (!hasOpenReportClaim(after)) {
        prepareCompleteOrder(tx, orderId, order, assignments[0] ?? null, hasOpenSeriousClaim(after), "No problem left open", at).apply();
        return "completed";
      }
    }
    if (outcome === "escalated") holdWrites(tx, earningFound, true, at);
    return outcome;
  });
}

// ---------------------------------------------------------------------------
// Views, in the shape of the Supabase functions
// ---------------------------------------------------------------------------
const byOpened = (a: Found, b: Found) => String(b.data.openedAt).localeCompare(String(a.data.openedAt));

/** The buyer's own claims, optionally for one order. */
export async function buyerClaims(store: Store, buyerId: string, orderId?: string) {
  const found = await store.query({ collection: "claims", where: orderId ? [["buyerId", buyerId], ["orderId", orderId]] : [["buyerId", buyerId]], limit: 100 });
  const orders = new Map<string, Doc | null>();
  const rows = [];
  for (const c of found.sort(byOpened).slice(0, 50)) {
    const oid = (c.data.orderId as string | null) ?? null;
    if (oid && !orders.has(oid)) orders.set(oid, await store.get(`orders/${oid}`));
    const order = oid ? orders.get(oid) : null;
    rows.push({
      claim_id: idOf(c.path), order_id: oid, order_number: (order?.orderNumber as number | undefined) ?? null, category: c.data.category as string, status: c.data.status as string,
      description: c.data.description as string, seller_action: (c.data.sellerAction as string | null) ?? null, seller_response_due_at: (c.data.sellerResponseDueAt as string | null) ?? null,
      resolution_note: (c.data.resolutionNote as string | null) ?? null, opened_at: c.data.openedAt as string, resolved_at: (c.data.resolvedAt as string | null) ?? null,
      review_ends_at: (order?.reviewEndsAt as string | null | undefined) ?? null,
    });
  }
  return rows;
}

/** A checker's claims. Never the buyer's identity, never payment matters. */
export async function sellerClaims(store: Store, sellerId: string, orderId?: string) {
  const found = await store.query({ collection: "claims", where: orderId ? [["sellerId", sellerId], ["orderId", orderId]] : [["sellerId", sellerId]], limit: 100 });
  const rows = [];
  for (const c of found.sort(byOpened).slice(0, 50)) {
    if (["payment_problem", "cash_refund_demand", "system_fault"].includes(c.data.category as string) || !c.data.orderId) continue;
    const order = await store.get(`orders/${c.data.orderId as string}`);
    rows.push({
      claim_id: idOf(c.path), order_id: c.data.orderId as string, order_number: order?.orderNumber as number, category: c.data.category as string, status: c.data.status as string,
      description: STANDARD_CLAIM.includes(c.data.category as string) ? (c.data.description as string) : null,
      seller_action: (c.data.sellerAction as string | null) ?? null, seller_response_due_at: (c.data.sellerResponseDueAt as string | null) ?? null,
      seller_response: (c.data.sellerResponse as string | null) ?? null, resolution_note: (c.data.resolutionNote as string | null) ?? null,
      opened_at: c.data.openedAt as string, resolved_at: (c.data.resolvedAt as string | null) ?? null,
    });
  }
  return rows;
}

async function adminRow(store: Store, c: Found) {
  const oid = (c.data.orderId as string | null) ?? null;
  const order = oid ? await store.get(`orders/${oid}`) : null;
  const d = c.data;
  return {
    id: idOf(c.path), category: d.category as string, severity: d.severity as string, status: d.status as string, source: d.source as string, description: d.description as string,
    seller_response: (d.sellerResponse as string | null) ?? null, seller_action: (d.sellerAction as string | null) ?? null,
    seller_response_due_at: (d.sellerResponseDueAt as string | null) ?? null, seller_responded_at: (d.sellerRespondedAt as string | null) ?? null,
    resolution_note: (d.resolutionNote as string | null) ?? null, resolved_at: (d.resolvedAt as string | null) ?? null, opened_at: d.openedAt as string,
    order_id: oid, buyer_id: (d.buyerId as string | null) ?? null, seller_id: (d.sellerId as string | null) ?? null, reference_key: (d.referenceKey as string | null) ?? null,
    orders: order ? { order_number: order.orderNumber as number, status: order.status as string } : null,
  };
}

export async function adminListClaims(store: Store, scope: "needs_decision" | "waiting" | "closed") {
  const statuses = scope === "needs_decision" ? ["escalated", "seller_responded"] : scope === "waiting" ? ["open", "corrected"] : ["upheld", "rejected", "resolved", "withdrawn"];
  const found = (await Promise.all(statuses.map((status) => store.query({ collection: "claims", where: [["status", status]], orderBy: ["openedAt", scope === "needs_decision" ? "asc" : "desc"], limit: 100 })))).flat();
  found.sort((a, b) => (scope === "needs_decision" ? 1 : -1) * String(a.data.openedAt).localeCompare(String(b.data.openedAt)));
  return Promise.all(found.slice(0, 100).map((c) => adminRow(store, c)));
}

export async function adminGetClaim(store: Store, claimId: string) {
  const data = await store.get(`claims/${claimId}`);
  return data ? adminRow(store, { path: `claims/${claimId}`, data }) : null;
}

export async function adminClaimEvents(store: Store, claimId: string) {
  const found = await store.query({ collection: `claims/${claimId}/events`, orderBy: ["at", "asc"], limit: 200 });
  return found
    .sort((a, b) => String(a.data.at).localeCompare(String(b.data.at)) || Number(a.data.n ?? 0) - Number(b.data.n ?? 0))
    .map((e, i) => ({ id: i + 1, actor_role: e.data.actorRole as string, event: e.data.event as string, note: (e.data.note as string | null) ?? null, created_at: e.data.at as string }));
}

export async function countClaims(store: Store, kind: "needs_decision" | "unresolved"): Promise<number> {
  const statuses = kind === "needs_decision" ? ["escalated", "seller_responded"] : OPEN_CLAIM;
  const counts = await Promise.all(statuses.map(async (status) => (await store.query({ collection: "claims", where: [["status", status]], limit: 500 })).length));
  return counts.reduce((a, b) => a + b, 0);
}
