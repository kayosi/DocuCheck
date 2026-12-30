import { beforeEach, describe, expect, it } from "vitest";

import { notify } from "@/features/orders-firebase/engine";
import * as ops from "@/features/orders-firebase/earnings-ops";
import * as sched from "@/features/orders-firebase/scheduler";
import * as tg from "@/features/orders-firebase/telegram";
import { runJobs } from "@/features/jobs/runner";
import { MemoryStore } from "@/lib/store/memory";

const T0 = new Date("2026-12-26T10:00:00Z");
let clock = T0;
let store: MemoryStore;
const deps = () => ({ store, now: () => clock });
const iso = (offsetMin: number) => new Date(T0.getTime() + offsetMin * 60_000).toISOString();
const minutes = (m: number) => { clock = new Date(clock.getTime() + m * 60_000); };
const put = (fn: (tx: Parameters<Parameters<MemoryStore["transaction"]>[0]>[0]) => void) => store.transaction(async (tx) => fn(tx));
const earning = (id: string, seller: string, amount: number, status = "payable", at = iso(-60)) =>
  put((tx) => {
    tx.create(`orders/${id}`, { orderNumber: Number(id.replace(/\D/g, "")) || 1, status: "completed", assignedSellerId: seller, buyerId: "b1", completedAt: at, charge: { priceKesCents: amount * 2, voidedAt: null } });
    tx.create(`sellerEarnings/${id}`, { sellerId: seller, orderId: id, amountKesCents: amount, status, holdReason: null, createdAt: at, payoutId: null });
  });

beforeEach(async () => {
  clock = T0; store = new MemoryStore();
  await put((tx) => {
    tx.create("users/s1", { role: "seller", fullName: "Sam Checker", status: "active" });
    tx.create("users/s2", { role: "seller", fullName: "Kim Checker", status: "active" });
    tx.create("sellers/s1", { status: "active" });
    tx.create("sellers/s2", { status: "active" });
  });
});

describe("earnings and payouts", () => {
  it("lists a checker's own earnings and payouts with order numbers only", async () => {
    await earning("o1", "s1", 8000);
    await earning("o2", "s2", 5000);
    const rows = await ops.sellerEarningsList(store, "s1");
    expect(rows).toEqual([expect.objectContaining({ id: "o1", amount_kes_cents: 8000, status: "payable", orders: { order_number: 1 } })]);
    expect(JSON.stringify(rows)).not.toMatch(/16000|b1|price/);
  });
  it("pays every payable earning at the amount the administrator saw, and not twice", async () => {
    await earning("o1", "s1", 8000);
    await earning("o2", "s1", 4000);
    await earning("o3", "s1", 3000, "held");
    await earning("o4", "s2", 5000);
    await expect(ops.adminRecordPayout(deps(), { adminId: "a1", sellerId: "s1", expectedKesCents: 9999, method: "mpesa", reference: "QWE123" })).rejects.toThrow(/changed to KES 120.00/);
    const id = await ops.adminRecordPayout(deps(), { adminId: "a1", sellerId: "s1", expectedKesCents: 12000, method: "mpesa", reference: "QWE123", note: "Weekly" });
    expect((await store.get(`sellerPayouts/${id}`))).toMatchObject({ sellerId: "s1", amountKesCents: 12000, recordedBy: "a1" });
    expect((await store.get("sellerEarnings/o1"))).toMatchObject({ status: "paid", payoutId: id });
    expect((await store.get("sellerEarnings/o3"))!.status).toBe("held");
    expect((await store.get("sellerEarnings/o4"))!.status).toBe("payable");
    await expect(ops.adminRecordPayout(deps(), { adminId: "a1", sellerId: "s1", expectedKesCents: 12000, method: "mpesa", reference: "QWE124" })).rejects.toThrow(/nothing payable/);
    await expect(ops.adminRecordPayout(deps(), { adminId: "a1", sellerId: "s2", expectedKesCents: 5000, method: "mpesa", reference: "qwe123" })).rejects.toThrow(/already been recorded/);
    expect((await store.get("sellerEarnings/o4"))!.status).toBe("payable");
    expect((await store.query({ collection: "auditLogs", where: [["action", "payout.recorded"]] })).length).toBe(1);
    expect((await store.query({ collection: "notifications", where: [["kind", "seller.payout"]] })).length).toBe(1);
    expect((await ops.sellerPayoutsList(store, "s1"))[0]).toMatchObject({ amount_kes_cents: 12000, external_reference: "QWE123" });
  });
  it("validates method, reference, time and checker", async () => {
    await earning("o1", "s1", 8000);
    const base = { adminId: "a1", sellerId: "s1", expectedKesCents: 8000, method: "mpesa", reference: "QWE123" };
    await expect(ops.adminRecordPayout(deps(), { ...base, method: "M Pesa!" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(ops.adminRecordPayout(deps(), { ...base, reference: "ab" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(ops.adminRecordPayout(deps(), { ...base, paidAt: iso(60) })).rejects.toThrow(/future/);
    await expect(ops.adminRecordPayout(deps(), { ...base, sellerId: "nobody" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("shows balances and history to the administrator", async () => {
    await earning("o1", "s1", 8000);
    await earning("o3", "s1", 3000, "held");
    await earning("o4", "s2", 5000);
    await ops.adminRecordPayout(deps(), { adminId: "a1", sellerId: "s2", expectedKesCents: 5000, method: "bank", reference: "BANK-1" });
    const balances = await ops.adminSellerBalances(store);
    expect(balances.map((b) => [b.seller_name, b.payable_kes_cents, b.held_kes_cents, b.paid_kes_cents])).toEqual([["Sam Checker", 8000, 3000, 0], ["Kim Checker", 0, 0, 5000]]);
    expect(balances[1]!.last_payout_at).toBe(clock.toISOString());
    expect(await ops.adminPayoutHistory(store)).toEqual([expect.objectContaining({ seller_name: "Kim Checker", method: "bank", external_reference: "BANK-1" })]);
  });
  it("refuses a payout bigger than one transaction can hold", async () => {
    for (let i = 0; i < ops.MAX_EARNINGS_PER_PAYOUT + 1; i++) await earning(`o${i + 1}`, "s1", 100);
    await expect(ops.adminRecordPayout(deps(), { adminId: "a1", sellerId: "s1", expectedKesCents: 100, method: "mpesa", reference: "BIG1" })).rejects.toThrow(/Contact the developer/);
  });
});

describe("administrator reports", () => {
  it("adds up sales, checker cost and margin per Nairobi day", async () => {
    await earning("o1", "s1", 8000, "payable", iso(-30));
    await earning("o2", "s1", 6000, "voided", iso(-20));
    await earning("o3", "s2", 5000, "payable", new Date(T0.getTime() - 3 * 86_400_000).toISOString());
    const report = await ops.adminSalesReport(store, 7, clock);
    expect(report).toHaveLength(7);
    expect(report[0]).toMatchObject({ completed_orders: 2, sales_kes_cents: 16000 + 12000, seller_cost_kes_cents: 8000, margin_kes_cents: 20000 });
    expect(report.find((r) => r.day === report[3]!.day)).toMatchObject({ completed_orders: 1, margin_kes_cents: 5000 });
    expect(report.reduce((n, r) => n + r.completed_orders, 0)).toBe(3);
  });
  it("measures a checker's completed jobs, speed, punctuality, misses and complaints", async () => {
    await put((tx) => {
      tx.create("orders/o1", { orderNumber: 1, status: "completed", assignedSellerId: "s1", deliveredAt: iso(30) });
      tx.create("assignments/a1", { orderId: "o1", sellerId: "s1", createdAt: iso(0), uploadDueAt: iso(60), releasedAt: null, releaseReason: null });
      tx.create("orders/o2", { orderNumber: 2, status: "delivered", assignedSellerId: "s1", deliveredAt: iso(100) });
      tx.create("assignments/a2", { orderId: "o2", sellerId: "s1", createdAt: iso(0), uploadDueAt: iso(60), releasedAt: null, releaseReason: null });
      tx.create("orders/o3", { orderNumber: 3, status: "available", assignedSellerId: null });
      tx.create("assignments/a3", { orderId: "o3", sellerId: "s1", createdAt: iso(0), uploadDueAt: iso(60), releasedAt: iso(70), releaseReason: "missed_deadline" });
      tx.create("claims/c1", { sellerId: "s1", source: "buyer", status: "open" });
      tx.create("claims/c2", { sellerId: "s1", source: "system", status: "open" });
    });
    const rows = await ops.adminSellerPerformance(store, clock);
    expect(rows[0]).toMatchObject({ seller_name: "Sam Checker", completed_jobs: 1, avg_delivery_minutes: 65, on_time_percent: 50, missed_deadlines: 1, missed_last_30_days: 1, complaints: 1 });
    expect(rows[1]).toMatchObject({ seller_name: "Kim Checker", completed_jobs: 0, avg_delivery_minutes: null, on_time_percent: null });
  });
  it("lists overdue, due-soon and recently missed jobs", async () => {
    await put((tx) => {
      for (const [n, due] of [[1, -10], [2, 30], [3, 120]] as const) {
        tx.create(`orders/o${n}`, { orderNumber: n, status: "assigned" });
        tx.create(`assignments/a${n}`, { orderId: `o${n}`, sellerId: "s1", uploadDueAt: iso(due), releasedAt: null, releaseReason: null });
      }
      tx.create("orders/o4", { orderNumber: 4, status: "available" });
      tx.create("assignments/a4", { orderId: "o4", sellerId: "s2", uploadDueAt: iso(-100), releasedAt: iso(-90), releaseReason: "missed_deadline" });
    });
    const late = await ops.adminLateJobs(store, clock);
    expect(late.map((l) => [l.order_number, l.kind])).toEqual([[2, "due_soon"], [4, "missed"], [1, "overdue"]].sort((a, b) => String(a[1]).localeCompare(String(b[1]))));
  });
});

describe("telegram linking", () => {
  it("links a chat with a code once, within fifteen minutes", async () => {
    const code = await tg.createTelegramCode(deps(), "s1");
    expect(code).toMatch(/^[A-F0-9]{10}$/);
    expect(await tg.linkTelegram(deps(), code.toLowerCase(), "1234567")).toBe("linked");
    expect(await tg.sellerTelegramLinked(store, "s1")).toBe(true);
    expect(await tg.linkTelegram(deps(), code, "1234567")).toBe("invalid");
    expect((await store.query({ collection: "auditLogs", where: [["action", "seller.telegram_linked"]] })).length).toBe(1);
  });
  it("expires, refuses bad input, a chat already linked to someone else, and non-checkers", async () => {
    const code = await tg.createTelegramCode(deps(), "s1");
    minutes(16);
    expect(await tg.linkTelegram(deps(), code, "1234567")).toBe("invalid");
    expect(await tg.linkTelegram(deps(), "ZZZ", "1234567")).toBe("invalid");
    const fresh = await tg.createTelegramCode(deps(), "s1");
    expect(await tg.linkTelegram(deps(), fresh, "-100200")).toBe("invalid");
    await tg.linkTelegram(deps(), fresh, "555");
    const other = await tg.createTelegramCode(deps(), "s2");
    expect(await tg.linkTelegram(deps(), other, "555")).toBe("taken");
    await expect(tg.createTelegramCode(deps(), "b1")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("a new code replaces the old, and unlinking is recorded and repeatable", async () => {
    const first = await tg.createTelegramCode(deps(), "s1");
    const second = await tg.createTelegramCode(deps(), "s1");
    expect(await tg.linkTelegram(deps(), first, "777")).toBe("invalid");
    expect(await tg.linkTelegram(deps(), second, "777")).toBe("linked");
    await tg.unlinkTelegram(deps(), "s1");
    await tg.unlinkTelegram(deps(), "s1");
    expect(await tg.sellerTelegramLinked(store, "s1")).toBe(false);
    expect((await store.query({ collection: "auditLogs", where: [["action", "seller.telegram_unlinked"]] })).length).toBe(1);
  });
});

describe("scheduled jobs", () => {
  it("lets only one server hold a job until the lease runs out", async () => {
    expect(await sched.claimJob(deps(), "deadlines")).toBe(true);
    expect(await sched.claimJob(deps(), "deadlines")).toBe(false);
    expect(await sched.claimJob(deps(), "outbox")).toBe(true);
    minutes(5);
    expect(await sched.claimJob(deps(), "deadlines")).toBe(true);
  });
  it("runs once when two servers start together", async () => {
    const results = await Promise.all([sched.claimJob(deps(), "pay_later"), sched.claimJob(deps(), "pay_later")]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });
  it("records a heartbeat and keeps failed runs for the health page", async () => {
    const jobs = [
      { name: "deadlines", run: async () => ({ summary: { due: 2 }, failures: 0 }) },
      { name: "outbox", run: async () => ({ summary: { sent: 0 }, failures: 1 }) },
      { name: "pay_later", run: async () => { throw new Error("secret detail"); } },
    ];
    const summary = await runJobs(jobs, { claim: (j, s) => sched.claimJob(deps(), j, s), record: (r) => sched.recordJobResult(deps(), r) });
    expect(summary.failed).toBe(2);
    expect(await sched.lastRun(store, "deadlines")).toEqual({ ranAt: clock.toISOString(), failures: 0 });
    const health = await ops.adminSystemHealth(store, clock);
    expect(health.jobs.find((j) => j.job === "deadlines")).toMatchObject({ failures: 0, stale: false });
    expect(health.jobs.find((j) => j.job === "outbox")).toMatchObject({ failures: 1 });
    expect(health.jobs.find((j) => j.job === "unpaid_orders")).toMatchObject({ ran_at: null, stale: true });
    expect(health.failed_runs.map((r) => r.job).sort()).toEqual(["outbox", "pay_later"]);
    expect(JSON.stringify(health)).not.toMatch(/secret detail/);
    minutes(11);
    expect((await ops.adminSystemHealth(store, clock)).jobs.find((j) => j.job === "deadlines")!.stale).toBe(true);
  });
  it("cancels unpaid orders after their deadline, leaving those with a payment being checked", async () => {
    await put((tx) => {
      for (const n of [1, 2, 3]) {
        tx.create(`orders/o${n}`, {
          buyerId: "b1", orderNumber: n, status: "awaiting_payment", buyerDeadlineAt: iso(n === 3 ? 60 : -5),
          charge: { priceKesCents: 20000, creditAppliedKesCents: 0, receivedKesCents: 0, settledAt: null, voidedAt: null, kesPerUsdt: "129" },
        });
      }
      tx.create("payments/p2", { orderId: "o2", status: "pending" });
    });
    expect(await sched.cancelUnpaidOrders(deps())).toBe(1);
    expect((await store.get("orders/o1"))).toMatchObject({ status: "cancelled", charge: expect.objectContaining({ voidedAt: clock.toISOString() }) });
    expect((await store.get("orders/o2"))!.status).toBe("awaiting_payment");
    expect((await store.get("orders/o3"))!.status).toBe("awaiting_payment");
    expect(await store.get("creditBalances/b1")).toBeNull();
    expect(await sched.cancelUnpaidOrders(deps())).toBe(0);
    expect((await store.query({ collection: "notifications", where: [["kind", "order.cancelled"]] })).length).toBe(1);
  });
  it("housekeeping removes only what is old", async () => {
    await put((tx) => {
      tx.create("jobRunLog/old", { job: "x", ok: true, finishedAt: new Date(T0.getTime() - 8 * 86_400_000).toISOString() });
      tx.create("jobRunLog/new", { job: "x", ok: true, finishedAt: iso(-5) });
      tx.create("telegramCodes/OLDCODE", { userId: "s1", expiresAt: iso(-1) });
      tx.create("telegramCodes/NEWCODE", { userId: "s2", expiresAt: iso(10) });
      notify(tx, "b1", "order.completed", "Old", "x", "d1", new Date(T0.getTime() - 100 * 86_400_000).toISOString());
    });
    const out = await sched.housekeeping(deps());
    expect(out).toMatchObject({ runs: 1, codes: 1 });
    expect(await store.get("jobRunLog/new")).not.toBeNull();
    expect(await store.get("telegramCodes/NEWCODE")).not.toBeNull();
  });
});
