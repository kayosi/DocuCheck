// Checker earnings and payouts, administrator reports, and system health, on the
// Store. Ports of admin_record_payout, admin_seller_balances, admin_payout_history,
// admin_sales_report, admin_seller_performance, admin_late_jobs and
// admin_system_health. Administrators only see these figures: they hold buyer prices
// and checker rates side by side.
//
// An earning belongs to the checker whether or not the buyer has paid. A payout covers
// every payable earning, and the administrator states the amount they expect so a change
// in between is noticed. Financial records are never deleted or rewritten: a payout
// marks earnings paid and stays.

import { AppError } from "@/lib/errors";
import { writeAudit } from "@/lib/store/audit";
import { newId } from "@/lib/store/keys";
import { claimUnique } from "@/lib/store/unique";
import type { Doc, Found, Store } from "@/lib/store/types";

import { isOpenClaim } from "./claim-core";
import { kes, ms, nairobiDay, notify, type Deps } from "./engine";
import { targetsFor } from "./outbox";

const MINUTE = 60_000;
const DAY = 86_400_000;
/** One payout is one transaction; Firestore allows 500 writes in it. */
export const MAX_EARNINGS_PER_PAYOUT = 400;
const idOf = (path: string) => path.split("/").at(-1)!;
const invalid = (m: string) => new AppError("VALIDATION", m);
const conflict = (m: string) => new AppError("CONFLICT", m);

// ---------------------------------------------------------------------------
// The checker's own earnings
// ---------------------------------------------------------------------------
export async function sellerEarningsList(store: Store, sellerId: string) {
  const found = await store.query({ collection: "sellerEarnings", where: [["sellerId", sellerId]], orderBy: ["createdAt", "desc"], limit: 50 });
  const orders = await Promise.all(found.map((e) => store.get(`orders/${(e.data.orderId as string) ?? idOf(e.path)}`)));
  return found.map((e, i) => ({
    id: idOf(e.path), amount_kes_cents: e.data.amountKesCents as number, status: e.data.status as string, hold_reason: (e.data.holdReason as string | null) ?? null,
    created_at: e.data.createdAt as string, orders: { order_number: (orders[i]?.orderNumber as number | undefined) ?? 0 },
  }));
}

export async function sellerPayoutsList(store: Store, sellerId: string) {
  const found = await store.query({ collection: "sellerPayouts", where: [["sellerId", sellerId]], orderBy: ["paidAt", "desc"], limit: 50 });
  return found.map((p) => ({
    id: idOf(p.path), amount_kes_cents: p.data.amountKesCents as number, method: p.data.method as string,
    external_reference: p.data.externalReference as string, paid_at: p.data.paidAt as string,
  }));
}

// ---------------------------------------------------------------------------
// Payouts (administrator)
// ---------------------------------------------------------------------------
export async function adminRecordPayout(
  deps: Deps, input: { adminId: string; sellerId: string; expectedKesCents: number; method: string; reference: string; note?: string | null; paidAt?: string | null },
): Promise<string> {
  const reference = input.reference.trim();
  if (!/^[a-z0-9_]{2,40}$/.test(input.method)) throw invalid("Enter how the payout was sent, for example mpesa or bank");
  if (reference.length < 3 || reference.length > 200) throw invalid("Enter the transaction reference of the payout");
  const payoutId = newId();
  await deps.store.transaction(async (tx) => {
    const now = deps.now();
    const paidAt = input.paidAt ? new Date(input.paidAt) : now;
    if (Number.isNaN(paidAt.getTime())) throw invalid("Enter a valid payout time");
    if (paidAt.getTime() > now.getTime() + 5 * MINUTE) throw invalid("The payout time is in the future");
    const [seller, payable] = await Promise.all([
      tx.get(`sellers/${input.sellerId}`),
      tx.query({ collection: "sellerEarnings", where: [["sellerId", input.sellerId], ["status", "payable"]], limit: MAX_EARNINGS_PER_PAYOUT + 1 }),
    ]);
    if (!seller) throw new AppError("NOT_FOUND", "Checker not found");
    if (payable.length === 0) throw conflict("This checker has nothing payable");
    if (payable.length > MAX_EARNINGS_PER_PAYOUT) throw conflict(`More than ${MAX_EARNINGS_PER_PAYOUT} earnings are payable. Contact the developer to split this payout`);
    const total = payable.reduce((sum, e) => sum + (e.data.amountKesCents as number), 0);
    if (total !== input.expectedKesCents) throw conflict(`The payable amount changed to ${kes(total)}. Reload and check it again.`);

    const at = now.toISOString();
    // The same reference cannot be recorded twice, whoever records it.
    claimUnique(tx, "payout-reference", reference, { payoutId, sellerId: input.sellerId }, { caseInsensitive: true });
    tx.create(`sellerPayouts/${payoutId}`, {
      sellerId: input.sellerId, amountKesCents: total, method: input.method, externalReference: reference, note: input.note?.trim() || null,
      paidAt: paidAt.toISOString(), recordedBy: input.adminId, createdAt: at,
    });
    for (const e of payable) tx.update(e.path, { status: "paid", payoutId, paidAt: paidAt.toISOString(), updatedAt: at });
    writeAudit(tx, { actorId: input.adminId, action: "payout.recorded", entityType: "sellerPayouts", entityId: payoutId, details: { sellerId: input.sellerId, amountKesCents: total, method: input.method, reference, earnings: payable.length }, at });
    notify(tx, input.sellerId, "seller.payout", "Payout recorded", `${kes(total)} was paid to you (${input.method}).`, `payout:${payoutId}`, at);
  }).catch((error: unknown) => {
    // claimUnique fails the commit when the reference exists.
    if (error instanceof AppError && error.code === "CONFLICT" && /already exists/i.test(error.message)) throw conflict("This payout reference has already been recorded");
    throw error;
  });
  return payoutId;
}

async function namesOf(store: Store, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  const users = await Promise.all(unique.map((id) => store.get(`users/${id}`)));
  return new Map(unique.map((id, i) => [id, (users[i]?.fullName as string | undefined) ?? "Unknown"]));
}

export async function adminSellerBalances(store: Store) {
  const sellers = await store.query({ collection: "sellers", limit: 300 });
  const ids = sellers.map((s) => idOf(s.path));
  const [names, earnings, payouts] = await Promise.all([
    namesOf(store, ids),
    Promise.all(ids.map((id) => store.query({ collection: "sellerEarnings", where: [["sellerId", id]], limit: 2000 }))),
    Promise.all(ids.map((id) => store.query({ collection: "sellerPayouts", where: [["sellerId", id]], orderBy: ["paidAt", "desc"], limit: 1 }))),
  ]);
  const sum = (list: Found[], status: string) => list.filter((e) => e.data.status === status).reduce((a, e) => a + (e.data.amountKesCents as number), 0);
  return sellers
    .map((s, i) => ({
      seller_id: ids[i]!, seller_name: names.get(ids[i]!)!, status: s.data.status as string, payable_kes_cents: sum(earnings[i]!, "payable"),
      held_kes_cents: sum(earnings[i]!, "held"), paid_kes_cents: sum(earnings[i]!, "paid"), last_payout_at: (payouts[i]![0]?.data.paidAt as string | undefined) ?? null,
    }))
    .sort((a, b) => b.payable_kes_cents - a.payable_kes_cents || a.seller_name.localeCompare(b.seller_name));
}

export async function adminPayoutHistory(store: Store, limit = 50) {
  const found = await store.query({ collection: "sellerPayouts", orderBy: ["paidAt", "desc"], limit: Math.min(Math.max(limit, 1), 200) });
  const names = await namesOf(store, found.map((p) => p.data.sellerId as string));
  return found.map((p) => ({
    id: idOf(p.path), seller_id: p.data.sellerId as string, seller_name: names.get(p.data.sellerId as string)!, amount_kes_cents: p.data.amountKesCents as number,
    method: p.data.method as string, external_reference: p.data.externalReference as string, note: (p.data.note as string | null) ?? null, paid_at: p.data.paidAt as string,
  }));
}

// ---------------------------------------------------------------------------
// Reports (administrator)
// ---------------------------------------------------------------------------
/** Completed orders per Nairobi day: what buyers paid, what checkers earned, and the margin. */
export async function adminSalesReport(store: Store, days: number, now: Date) {
  const span = Math.min(Math.max(Math.floor(days) || 30, 1), 366);
  const labels = Array.from({ length: span }, (_, i) => nairobiDay(new Date(now.getTime() - i * DAY).toISOString()));
  const oldest = labels.at(-1)!;
  const completed = (await store.query({ collection: "orders", where: [["status", "completed"]], orderBy: ["completedAt", "desc"], limit: 3000 }))
    .filter((o) => o.data.completedAt && nairobiDay(o.data.completedAt as string) >= oldest);
  const earnings = await Promise.all(completed.map((o) => store.get(`sellerEarnings/${idOf(o.path)}`)));
  const byDay = new Map(labels.map((d) => [d, { count: 0, sales: 0, cost: 0 }]));
  completed.forEach((o, i) => {
    const row = byDay.get(nairobiDay(o.data.completedAt as string));
    if (!row) return;
    const charge = (o.data.charge ?? null) as Doc | null;
    row.count += 1;
    if (charge && !charge.voidedAt) row.sales += charge.priceKesCents as number;
    if (earnings[i] && earnings[i]!.status !== "voided") row.cost += earnings[i]!.amountKesCents as number;
  });
  return labels.map((day) => {
    const r = byDay.get(day)!;
    return { day, completed_orders: r.count, sales_kes_cents: r.sales, seller_cost_kes_cents: r.cost, margin_kes_cents: r.sales - r.cost };
  });
}

export async function adminSellerPerformance(store: Store, now: Date) {
  const sellers = await store.query({ collection: "sellers", limit: 200 });
  const ids = sellers.map((s) => idOf(s.path));
  const [names, assignmentLists, claimLists] = await Promise.all([
    namesOf(store, ids),
    Promise.all(ids.map((id) => store.query({ collection: "assignments", where: [["sellerId", id]], limit: 2000 }))),
    Promise.all(ids.map((id) => store.query({ collection: "claims", where: [["sellerId", id], ["source", "buyer"]], limit: 1000 }))),
  ]);
  const rows = [];
  for (let i = 0; i < ids.length; i++) {
    const own = assignmentLists[i]!;
    const kept = own.filter((a) => a.data.releasedAt === null);
    const orders = await Promise.all(kept.map((a) => store.get(`orders/${a.data.orderId as string}`)));
    const delivered = kept.map((a, k) => ({ a, o: orders[k] })).filter((x) => x.o?.deliveredAt);
    const minutes = delivered.map((x) => (ms(x.o!.deliveredAt) - ms(x.a.data.createdAt)) / MINUTE);
    const onTime = delivered.filter((x) => ms(x.o!.deliveredAt) <= ms(x.a.data.uploadDueAt)).length;
    const missed = own.filter((a) => a.data.releaseReason === "missed_deadline");
    rows.push({
      seller_id: ids[i]!, seller_name: names.get(ids[i]!)!, status: sellers[i]!.data.status as string,
      completed_jobs: orders.filter((o) => o?.status === "completed" && o.assignedSellerId === ids[i]).length,
      avg_delivery_minutes: minutes.length ? Math.round(minutes.reduce((a, b) => a + b, 0) / minutes.length) : null,
      on_time_percent: delivered.length ? Math.round((100 * onTime) / delivered.length) : null,
      missed_deadlines: missed.length, missed_last_30_days: missed.filter((a) => a.data.releasedAt && now.getTime() - ms(a.data.releasedAt) < 30 * DAY).length,
      complaints: claimLists[i]!.length,
    });
  }
  return rows.sort((a, b) => b.completed_jobs - a.completed_jobs || a.seller_name.localeCompare(b.seller_name));
}

export async function adminLateJobs(store: Store, now: Date) {
  const horizon = new Date(now.getTime() + 60 * MINUTE).toISOString();
  const [live, missed] = await Promise.all([
    store.query({ collection: "assignments", where: [["releasedAt", null]], orderBy: ["uploadDueAt", "asc"], limit: 300 }),
    store.query({ collection: "assignments", where: [["releaseReason", "missed_deadline"]], orderBy: ["releasedAt", "desc"], limit: 100 }),
  ]);
  const dueSoon = live.filter((a) => (a.data.uploadDueAt as string) <= horizon);
  const recentlyMissed = missed.filter((a) => now.getTime() - ms(a.data.releasedAt) < 7 * DAY);
  const orders = await Promise.all([...dueSoon, ...recentlyMissed].map((a) => store.get(`orders/${a.data.orderId as string}`)));
  const names = await namesOf(store, [...dueSoon, ...recentlyMissed].map((a) => a.data.sellerId as string));
  const rows: { kind: string; order_id: string; order_number: number; seller_id: string; seller_name: string; due_at: string }[] = [];
  [...dueSoon, ...recentlyMissed].forEach((a, i) => {
    const isMissed = i >= dueSoon.length;
    const order = orders[i];
    if (!order || (!isMissed && order.status !== "assigned")) return;
    rows.push({
      kind: isMissed ? "missed" : ms(a.data.uploadDueAt) <= now.getTime() ? "overdue" : "due_soon", order_id: a.data.orderId as string, order_number: order.orderNumber as number,
      seller_id: a.data.sellerId as string, seller_name: names.get(a.data.sellerId as string)!, due_at: (isMissed ? a.data.releasedAt : a.data.uploadDueAt) as string,
    });
  });
  return rows.sort((a, b) => a.kind.localeCompare(b.kind) || b.due_at.localeCompare(a.due_at)).slice(0, 200);
}

// ---------------------------------------------------------------------------
// System health
// ---------------------------------------------------------------------------
export const FIREBASE_JOBS = ["deadlines", "unpaid_orders", "payments", "pay_later", "outbox", "housekeeping", "ai_chats", "homework_support"] as const;

export async function adminSystemHealth(store: Store, now: Date) {
  const [beats, failedRuns, pending, failed, system, pendingScans, mismatched, settings] = await Promise.all([
    Promise.all(FIREBASE_JOBS.map((job) => store.get(`jobRuns/${job}`))),
    store.query({ collection: "jobRunLog", where: [["ok", false]], orderBy: ["finishedAt", "desc"], limit: 20 }),
    store.query({ collection: "notifications", where: [["dispatch", "pending"]], orderBy: ["nextAttemptAt", "asc"], limit: 200 }),
    store.query({ collection: "notifications", where: [["dispatch", "failed"]], limit: 500 }),
    store.query({ collection: "claims", where: [["source", "system"]], limit: 500 }),
    store.query({ collection: "documents", where: [["scanStatus", "pending"]], limit: 500 }),
    store.query({ collection: "payments", where: [["status", "mismatch"]], limit: 500 }),
    store.get("settings/marketplace"),
  ]);
  // Which channel a waiting message needs is decided when it is sent; count it the same way.
  let email = 0;
  let telegram = 0;
  for (const n of pending) {
    const targets = await targetsFor(store, n.data, idOf(n.path));
    if (targets.some((t) => t.channel === "email")) email += 1;
    if (targets.some((t) => t.channel === "telegram")) telegram += 1;
  }
  const oldest = pending.reduce<number | null>((min, n) => Math.min(min ?? Infinity, ms(n.data.at)), null);
  return {
    jobs: FIREBASE_JOBS.map((job, i) => ({
      job, ran_at: (beats[i]?.ranAt as string | undefined) ?? null, failures: (beats[i]?.failures as number | undefined) ?? 0,
      stale: !beats[i]?.ranAt || now.getTime() - ms(beats[i]!.ranAt) > 10 * MINUTE,
    })),
    failed_runs: failedRuns.filter((r) => now.getTime() - ms(r.data.finishedAt) < DAY).map((r) => ({ job: r.data.job as string, finished_at: r.data.finishedAt as string, error: (r.data.error as string | null) ?? null })),
    queued_email: email, queued_telegram: telegram,
    failed_messages_24h: failed.filter((n) => now.getTime() - ms(n.data.at) < DAY).length,
    oldest_queued_minutes: oldest === null ? 0 : Math.round((now.getTime() - oldest) / MINUTE),
    open_system_cases: system.filter(isOpenClaim).length,
    documents_awaiting_scan: pendingScans.filter((d) => !d.data.deletedAt).length,
    payments_needing_decision: mismatched.length,
    booking_open: settings ? (settings.bookingOpen as boolean | null) ?? null : null,
  };
}
