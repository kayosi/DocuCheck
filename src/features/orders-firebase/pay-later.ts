// Pay later on the Store: a repeat buyer the administrator approved may release an
// order to checkers before paying; payment is due one hour after the reports are
// delivered, at most five orders may be unpaid, and a late payment suspends the
// privilege. Ports of buyer_pay_later, use_pay_later, admin_set_pay_later, the
// request functions, admin lists, start_payment_clock and process_payment_dues.
//
// Checkers earn their rate whether or not the buyer has paid: nothing here touches
// seller earnings.

import { AppError } from "@/lib/errors";
import { writeAudit } from "@/lib/store/audit";
import { keyId, newId } from "@/lib/store/keys";
import type { Doc, Found, Store, Tx } from "@/lib/store/types";

import { ms, nairobiTime, notify, notifyAdmins, ref, transition, type Deps } from "./engine";

export const PAY_LATER_LIMIT = 5;
export const PAY_LATER_DUE_MINUTES = 60;
export const PAY_LATER_REMINDER_MINUTES = 15;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const idOf = (path: string) => path.split("/").at(-1)!;
const conflict = (message: string) => new AppError("CONFLICT", message);

type Reader = Pick<Tx, "get" | "query">;
type Charge = { priceKesCents: number; creditAppliedKesCents: number; settledAt: string | null; voidedAt: string | null; paymentDueAt?: string | null };
const chargeOf = (order: Doc) => (order.charge ?? null) as Charge | null;

export type Standing = { repeat: boolean; paidOrders: number; unpaid: Found[]; overdue: number; nextDueAt: string | null; outstandingKesCents: number };

/** What a buyer's orders say about pay later. Reads only. */
export async function standingOf(r: Reader, buyerId: string, now: number): Promise<Standing> {
  const orders = await r.query({ collection: "orders", where: [["buyerId", buyerId]], limit: 1000 });
  let paidOrders = 0;
  const unpaid: Found[] = [];
  for (const o of orders) {
    const c = chargeOf(o.data);
    if (!c || o.data.status === "cancelled") continue;
    if (c.settledAt) paidOrders += 1;
    else if (!c.voidedAt && o.data.accessBasis === "pay_later") unpaid.push(o);
  }
  const dues = unpaid.map((o) => chargeOf(o.data)!.paymentDueAt).filter((d): d is string => !!d).sort();
  return {
    repeat: paidOrders > 0,
    paidOrders,
    unpaid,
    overdue: dues.filter((d) => ms(d) <= now).length,
    nextDueAt: dues[0] ?? null,
    outstandingKesCents: unpaid.reduce((total, o) => total + chargeOf(o.data)!.priceKesCents - chargeOf(o.data)!.creditAppliedKesCents, 0),
  };
}

// ---------------------------------------------------------------------------
// The one-hour payment clock
// ---------------------------------------------------------------------------
/**
 * Starts the clock when the reports are delivered. Call it in the delivery
 * transaction, with the order as read there; apply() does nothing unless the
 * order was released on pay later and is still unpaid.
 */
export function prepareStartPaymentClock(tx: Tx, orderId: string, order: Doc, deliveredAt: string): { apply(): void } {
  const c = chargeOf(order);
  if (order.accessBasis !== "pay_later" || !c || c.settledAt || c.voidedAt || c.paymentDueAt) return { apply: () => undefined };
  const due = new Date(ms(deliveredAt) + PAY_LATER_DUE_MINUTES * MINUTE).toISOString();
  return {
    apply: () => {
      tx.update(`orders/${orderId}`, { charge: { ...c, paymentDueAt: due }, updatedAt: deliveredAt });
      notify(tx, order.buyerId as string, "paylater.due", `Pay for ${ref(order.orderNumber)} by ${nairobiTime(due)}`,
        "Your reports are ready. Payment is due within one hour of delivery.", `paylater-due:${orderId}`, deliveredAt);
    },
  };
}

// ---------------------------------------------------------------------------
// Buyer
// ---------------------------------------------------------------------------
export async function buyerPayLater(deps: Deps, buyerId: string) {
  const now = deps.now().getTime();
  const [account, s] = await Promise.all([deps.store.get(`payLaterAccounts/${buyerId}`), standingOf(deps.store, buyerId, now)]);
  return {
    status: (account?.status as string | undefined) ?? "none",
    repeat_buyer: s.repeat,
    unpaid: s.unpaid.length,
    max_unpaid: PAY_LATER_LIMIT,
    overdue: s.overdue,
    next_due_at: s.nextDueAt,
    reason: (account?.statusReason as string | null | undefined) ?? null,
  };
}

/** Releases an order awaiting payment to checkers before it is paid for. */
export async function usePayLater(deps: Deps, input: { buyerId: string; orderId: string }) {
  return deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const now = ms(at);
    const order = await tx.get(`orders/${input.orderId}`);
    if (!order || order.buyerId !== input.buyerId) throw new AppError("NOT_FOUND", "Order not found");
    const charge = chargeOf(order);
    if (order.status !== "awaiting_payment" || order.accessBasis || !charge || charge.settledAt || charge.voidedAt) {
      throw conflict("This order is not waiting for payment");
    }
    if (ms(order.buyerDeadlineAt) <= now) throw conflict("The deadline for this order has passed");
    const pending = await tx.query({ collection: "payments", where: [["orderId", input.orderId], ["status", "pending"]], limit: 1 });
    if (pending.length > 0) throw conflict("A payment for this order is already being checked");

    const account = await tx.get(`payLaterAccounts/${input.buyerId}`);
    if (!account || account.status !== "approved") throw conflict("Pay later is not available on your account. Pay for this order now.");
    const s = await standingOf(tx, input.buyerId, now);
    if (!s.repeat) throw conflict("Your first order must be paid for before pay later can be used");
    if (s.overdue > 0) throw conflict("Pay your overdue orders first");
    if (s.unpaid.length >= PAY_LATER_LIMIT) throw conflict(`You already have ${PAY_LATER_LIMIT} unpaid orders. Pay one before sending another.`);

    transition(tx, input.orderId, order, "available", "Released on pay later", { accessBasis: "pay_later", accessGrantedAt: at }, at, input.buyerId);
    // Touching the account makes two orders sent at once conflict instead of both passing the limit.
    tx.update(`payLaterAccounts/${input.buyerId}`, { lastUsedAt: at });
    notify(tx, input.buyerId, "paylater.used", `${ref(order.orderNumber)} was sent to checkers`,
      "Payment is due within one hour after the reports are delivered.", `paylater-used:${input.orderId}`, at);
    return "released" as const;
  });
}

type RequestState = { can_request: boolean; is_open: boolean; blocked_reason: string | null; declined_note: string | null };

async function requestState(r: Reader, buyerId: string, now: number): Promise<RequestState & { openId: string | null }> {
  const account = await r.get(`payLaterAccounts/${buyerId}`);
  const [last] = await r.query({ collection: "payLaterRequests", where: [["buyerId", buyerId]], orderBy: ["createdAt", "desc"], limit: 1 });
  const approved = account?.status === "approved";
  const open = !!last && !last.data.decidedAt && !(approved && ms(account!.approvedAt) >= ms(last.data.createdAt));
  const s = await standingOf(r, buyerId, now);
  let why: string | null = null;
  if (approved) why = "Pay later is already approved";
  else if (account?.status === "suspended") why = "Pay your late orders first";
  else if (!s.repeat) why = "Pay later opens after your first paid order";
  else if (s.overdue > 0) why = "Pay your overdue orders first";
  else if (!open && last?.data.decidedAt && now - ms(last.data.decidedAt) < DAY) why = "You can ask again 24 hours after the last answer";
  return {
    can_request: why === null && !open,
    is_open: open,
    blocked_reason: why,
    declined_note: last?.data.decidedAt && last.data.decisionNote ? (last.data.decisionNote as string) : null,
    openId: open ? idOf(last!.path) : null,
  };
}

export async function buyerPayLaterRequest(deps: Deps, buyerId: string): Promise<RequestState> {
  const { openId: _openId, ...state } = await requestState(deps.store, buyerId, deps.now().getTime());
  void _openId;
  return state;
}

/** Asking twice returns the open request instead of making another. */
export async function buyerRequestPayLater(deps: Deps, buyerId: string): Promise<string> {
  return deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const state = await requestState(tx, buyerId, ms(at));
    if (state.openId) return state.openId;
    if (!state.can_request) throw conflict(state.blocked_reason ?? "Pay later cannot be requested now");
    // A request left over from before an approval is closed, not reused.
    const [stale] = await tx.query({ collection: "payLaterRequests", where: [["buyerId", buyerId], ["decidedAt", null]], limit: 1 });
    if (stale) tx.update(stale.path, { decidedAt: at, decidedBy: buyerId, decisionNote: "Closed: approved" });
    const id = newId();
    tx.create(`payLaterRequests/${id}`, { buyerId, createdAt: at, decidedAt: null, decidedBy: null, decisionNote: null });
    notifyAdmins(tx, "payment.pay_later_requested", "Pay-later request", "A repeat buyer asked for pay later. Open Pay later to decide.", `paylater-request:${id}`, at);
    return id;
  });
}

// ---------------------------------------------------------------------------
// Administrator
// ---------------------------------------------------------------------------
export async function adminSetPayLater(deps: Deps, input: { adminId: string; buyerId: string; action: "approve" | "revoke"; reason?: string }): Promise<void> {
  if (input.action !== "approve" && input.action !== "revoke") throw new AppError("VALIDATION", "Choose approve or revoke");
  const note = input.reason?.trim() || null;
  await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const buyer = await tx.get(`users/${input.buyerId}`);
    if (!buyer || buyer.role !== "buyer") throw new AppError("NOT_FOUND", "Buyer not found");
    const account = await tx.get(`payLaterAccounts/${input.buyerId}`);
    const s = await standingOf(tx, input.buyerId, ms(at));
    if (input.action === "approve") {
      if (!s.repeat) throw conflict("First-time buyers must pay first. Pay later can be approved after one paid order.");
      if (s.overdue > 0) throw conflict("This buyer has overdue unpaid orders");
      if (account?.status !== "approved") {
        tx.set(`payLaterAccounts/${input.buyerId}`, { ...(account ?? { createdAt: at }), status: "approved", statusReason: note, approvedBy: input.adminId, approvedAt: at });
      }
      notify(tx, input.buyerId, "paylater.approved", "Pay later is approved",
        "You can send an order to checkers before paying. Payment is due one hour after delivery.", `paylater-approved:${at}`, at);
    } else {
      if (!note) throw new AppError("VALIDATION", "Give a reason for revoking pay later");
      if (!account) throw new AppError("NOT_FOUND", "This buyer has no pay-later approval");
      if (account.status !== "revoked") tx.update(`payLaterAccounts/${input.buyerId}`, { status: "revoked", statusReason: note.slice(0, 500) });
      notify(tx, input.buyerId, "paylater.revoked", "Pay later was withdrawn",
        "Orders must be paid for before they are sent to checkers. Unpaid orders are still due.", `paylater-revoked:${at}`, at);
    }
    writeAudit(tx, { actorId: input.adminId, action: `pay_later.${input.action}d`, entityType: "users", entityId: input.buyerId, details: { reason: note }, at });
  });
}

export async function adminDeclinePayLaterRequest(deps: Deps, input: { adminId: string; buyerId: string; reason: string }): Promise<void> {
  const reason = input.reason.trim();
  if (reason.length < 5) throw new AppError("VALIDATION", "Write a note of at least 5 characters");
  if (reason.length > 500) throw new AppError("VALIDATION", "Use 500 characters or fewer");
  await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const [open] = await tx.query({ collection: "payLaterRequests", where: [["buyerId", input.buyerId], ["decidedAt", null]], limit: 1 });
    if (!open) throw new AppError("NOT_FOUND", "There is no open request from this buyer");
    tx.update(open.path, { decidedAt: at, decidedBy: input.adminId, decisionNote: reason });
    notify(tx, input.buyerId, "paylater.declined", "Pay later was not approved", "Open an unpaid order to see why.", `paylater-declined:${idOf(open.path)}`, at);
    writeAudit(tx, { actorId: input.adminId, action: "pay_later.declined", entityType: "users", entityId: input.buyerId, details: { reason }, at });
  });
}

async function nameOf(store: Store, id: string) {
  return ((await store.get(`users/${id}`))?.fullName as string | undefined) ?? "";
}

export async function adminPayLaterRequests(deps: Deps) {
  const now = deps.now().getTime();
  const found = await deps.store.query({ collection: "payLaterRequests", where: [["decidedAt", null]], orderBy: ["createdAt", "asc"], limit: 100 });
  const rows = [];
  for (const f of found) {
    const buyerId = f.data.buyerId as string;
    const account = await deps.store.get(`payLaterAccounts/${buyerId}`);
    if (account?.status === "approved" && ms(account.approvedAt) >= ms(f.data.createdAt)) continue;
    const s = await standingOf(deps.store, buyerId, now);
    rows.push({
      request_id: idOf(f.path), buyer_id: buyerId, buyer_name: await nameOf(deps.store, buyerId), created_at: f.data.createdAt as string,
      paid_orders: s.paidOrders, unpaid: s.unpaid.length, overdue: s.overdue,
    });
  }
  return rows;
}

/** Buyers with an account, or who qualify for one. Reads at most 300 buyers. */
export async function adminPayLaterAccounts(deps: Deps) {
  const now = deps.now().getTime();
  const buyers = await deps.store.query({ collection: "users", where: [["role", "buyer"]], orderBy: ["createdAt", "desc"], limit: 300 });
  type Row = {
    buyer_id: string; buyer_name: string; status: string; status_reason: string | null; repeat_buyer: boolean; unpaid: number;
    overdue: number; outstanding_kes_cents: number; next_due_at: string | null; paid_orders: number;
  };
  const rows: Row[] = [];
  for (const b of buyers) {
    const id = idOf(b.path);
    const [account, s] = await Promise.all([deps.store.get(`payLaterAccounts/${id}`), standingOf(deps.store, id, now)]);
    if (!account && !s.repeat) continue;
    rows.push({
      buyer_id: id, buyer_name: (b.data.fullName as string) ?? "", status: (account?.status as string | undefined) ?? "none",
      status_reason: (account?.statusReason as string | null | undefined) ?? null, repeat_buyer: s.repeat, unpaid: s.unpaid.length,
      overdue: s.overdue, outstanding_kes_cents: s.outstandingKesCents, next_due_at: s.nextDueAt, paid_orders: s.paidOrders,
    });
  }
  const rank = (r: Row) => [r.status === "suspended" ? 0 : 1, -r.overdue, r.status === "none" ? 1 : 0] as const;
  return rows
    .sort((x, y) => {
      const a = rank(x), b = rank(y);
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
      return x.buyer_name.localeCompare(y.buyer_name);
    })
    .slice(0, 200);
}

type UnpaidRow = {
  order_id: string; order_number: number; buyer_id: string; buyer_name: string; status: string;
  amount_kes_cents: number; payment_due_at: string | null; delivered_at: string | null; created: string;
};

export async function adminUnpaidPayLater(deps: Deps) {
  const found = await deps.store.query({ collection: "orders", where: [["accessBasis", "pay_later"]], limit: 1000 });
  const rows: UnpaidRow[] = [];
  for (const f of found) {
    const c = chargeOf(f.data);
    if (!c || f.data.status === "cancelled" || c.settledAt || c.voidedAt) continue;
    rows.push({
      order_id: idOf(f.path), order_number: f.data.orderNumber as number, buyer_id: f.data.buyerId as string,
      buyer_name: await nameOf(deps.store, f.data.buyerId as string), status: f.data.status as string,
      amount_kes_cents: c.priceKesCents - c.creditAppliedKesCents, payment_due_at: c.paymentDueAt ?? null,
      delivered_at: (f.data.deliveredAt as string | null) ?? null, created: f.data.createdAt as string,
    });
  }
  return rows
    .sort((a, b) => (a.payment_due_at ?? "9").localeCompare(b.payment_due_at ?? "9") || a.created.localeCompare(b.created))
    .slice(0, 500)
    .map(({ created: _created, ...row }) => (void _created, row));
}

// ---------------------------------------------------------------------------
// Scheduled: reminders, then overdue suspension. Safe to repeat.
// ---------------------------------------------------------------------------
export async function processPaymentDues(deps: Deps): Promise<{ reminded: number; overdue: number; suspended: number }> {
  const start = deps.now().getTime();
  const found = await deps.store.query({ collection: "orders", where: [["accessBasis", "pay_later"]], limit: 1000 });
  const result = { reminded: 0, overdue: 0, suspended: 0 };
  for (const f of found) {
    const c = chargeOf(f.data);
    if (!c || c.settledAt || c.voidedAt || !c.paymentDueAt) continue;
    if (!["delivered", "completed"].includes(f.data.status as string)) continue;
    const due = ms(c.paymentDueAt);
    const orderId = idOf(f.path);
    const remind = due > start && due - PAY_LATER_REMINDER_MINUTES * MINUTE <= start;
    const late = due <= start;
    if (!remind && !late) continue;
    await deps.store.transaction(async (tx) => {
      const at = deps.now().toISOString();
      const order = await tx.get(`orders/${orderId}`);
      const charge = order ? chargeOf(order) : null;
      if (!order || !charge || charge.settledAt || charge.voidedAt || !charge.paymentDueAt) return;
      const buyerId = order.buyerId as string;
      const tag = ref(order.orderNumber);
      if (remind) {
        const key = `notifications/${keyId(`${buyerId}:paylater-reminder:${orderId}`)}`;
        if (await tx.get(key)) return;
        notify(tx, buyerId, "paylater.reminder", `Pay for ${tag} by ${nairobiTime(charge.paymentDueAt)}`,
          `Payment is due in about ${PAY_LATER_REMINDER_MINUTES} minutes. Late payment suspends pay later.`, `paylater-reminder:${orderId}`, at);
        result.reminded += 1;
        return;
      }
      // A payment already submitted is being checked: not the buyer's delay.
      const pending = await tx.query({ collection: "payments", where: [["orderId", orderId], ["status", "pending"]], limit: 1 });
      if (pending.length > 0) return;
      const account = await tx.get(`payLaterAccounts/${buyerId}`);
      const key = `notifications/${keyId(`${buyerId}:paylater-overdue:${orderId}`)}`;
      const told = await tx.get(key);
      if (!told) {
        notify(tx, buyerId, "paylater.overdue", `Payment for ${tag} is overdue`, "Pay now. Pay later is suspended until overdue orders are paid.", `paylater-overdue:${orderId}`, at);
        result.overdue += 1;
      }
      if (account?.status === "approved") {
        tx.update(`payLaterAccounts/${buyerId}`, { status: "suspended", statusReason: `Payment overdue for ${tag}`.slice(0, 500) });
        notifyAdmins(tx, "paylater.suspended", "Pay later suspended: payment overdue",
          `A buyer did not pay ${tag} on time. Their pay-later approval is suspended.`, `paylater-suspended:${orderId}`, at);
        result.suspended += 1;
      }
    });
  }
  return result;
}

