import { beforeEach, describe, expect, it } from "vitest";

import { placeOrder, type Deps } from "@/features/orders-firebase/engine";
import * as pl from "@/features/orders-firebase/pay-later";
import { recordProviderTransaction, submitPayment, verifyPendingPayment } from "@/features/orders-firebase/payments";
import { MemoryStore } from "@/lib/store/memory";

const T0 = new Date("2026-12-26T10:00:00Z");
let clock = T0;
let store: MemoryStore;
let deps: Deps;
const B = "b1";
const ADMIN = "adm";
const at = (m: number) => new Date(T0.getTime() + m * 60_000).toISOString();
const idOf = (p: string) => p.split("/")[1]!;

/** A finished, paid order: makes the buyer a repeat buyer. */
async function paidOrder(n: number, buyer = B) {
  await store.transaction(async (tx) =>
    tx.create(`orders/paid${buyer}${n}`, {
      buyerId: buyer, status: "completed", orderNumber: 900 + n, accessBasis: "verified_payment", createdAt: at(-1000), buyerDeadlineAt: at(-500),
      charge: { priceKesCents: 20000, creditAppliedKesCents: 0, receivedKesCents: 20000, settledAt: at(-900), voidedAt: null, kesPerUsdt: "129" },
    }),
  );
}
async function newOrder(n: number) {
  await store.transaction(async (tx) =>
    tx.create(`uploads/up${n}`, { buyerId: B, status: "verified", scanStatus: "clean", expiresAt: at(900), storagePath: `v/${n}`, originalFilename: "a.pdf", mimeType: "application/pdf", sizeBytes: 5, sha256: "x", scannedAt: at(0), orderId: null }),
  );
  return placeOrder(deps, { buyerId: B, uploadId: `up${n}`, priceId: "p1", exchangeRateId: 5, requiresScreenshot: false, evidenceNote: "" });
}
const approve = () => pl.adminSetPayLater(deps, { adminId: ADMIN, buyerId: B, action: "approve" });
const order = async (id: string) => (await store.get(`orders/${id}`))!;
async function deliver(id: string) {
  await store.transaction(async (tx) => {
    const o = (await tx.get(`orders/${id}`))!;
    const clockStart = pl.prepareStartPaymentClock(tx, id, o, clock.toISOString());
    tx.update(`orders/${id}`, { status: "delivered", deliveredAt: clock.toISOString() });
    clockStart.apply();
  });
}

beforeEach(async () => {
  clock = T0;
  store = new MemoryStore();
  deps = { store, now: () => clock };
  await store.transaction(async (tx) => {
    tx.create(`users/${B}`, { role: "buyer", status: "active", fullName: "Amina Buyer", createdAt: at(0) });
    tx.create("users/b2", { role: "buyer", status: "active", fullName: "First Timer", createdAt: at(0) });
    tx.create("serviceTypes/ai", { name: "AI", isActive: true });
    tx.create("buyerPrices/p1", { serviceTypeId: "ai", priceKesCents: 20000, turnaroundMinutes: 600, retired: false });
    tx.create("settings/exchangeRate", { id: 5, kesPerUsdt: "129.00" });
    tx.create("paymentMethods/usdt", { retired: false, currency: "USDT", name: "Binance Pay", receiver: "123456789", instructions: "Send", provider: "binance_pay" });
  });
});

describe("approval", () => {
  it("needs a paid order first", async () => {
    await expect(approve()).rejects.toThrow(/First-time buyers must pay first/);
    await paidOrder(1);
    await approve();
    expect((await pl.buyerPayLater(deps, B)).status).toBe("approved");
  });
  it("revocation needs a reason and an account, and is audited", async () => {
    await paidOrder(1);
    await expect(pl.adminSetPayLater(deps, { adminId: ADMIN, buyerId: B, action: "revoke", reason: "late" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await approve();
    await expect(pl.adminSetPayLater(deps, { adminId: ADMIN, buyerId: B, action: "revoke" })).rejects.toMatchObject({ code: "VALIDATION" });
    await pl.adminSetPayLater(deps, { adminId: ADMIN, buyerId: B, action: "revoke", reason: "Too many late payments" });
    expect(await pl.buyerPayLater(deps, B)).toMatchObject({ status: "revoked", reason: "Too many late payments" });
    expect((await store.query({ collection: "auditLogs", where: [["action", "pay_later.revoked"]] })).length).toBe(1);
  });
  it("refuses non-buyers", async () => {
    await expect(pl.adminSetPayLater(deps, { adminId: ADMIN, buyerId: "nobody", action: "approve" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("using pay later", () => {
  it("releases the order to checkers without payment", async () => {
    await paidOrder(1);
    await approve();
    const id = await newOrder(1);
    expect(await pl.usePayLater(deps, { buyerId: B, orderId: id })).toBe("released");
    expect(await order(id)).toMatchObject({ status: "available", accessBasis: "pay_later" });
    expect((await pl.buyerPayLater(deps, B)).unpaid).toBe(1);
  });
  it("is refused for first-time buyers, unapproved buyers, other people's orders and paid orders", async () => {
    const id = await newOrder(1);
    await expect(pl.usePayLater(deps, { buyerId: B, orderId: id })).rejects.toThrow(/not available/);
    await paidOrder(1);
    await approve();
    await expect(pl.usePayLater(deps, { buyerId: "intruder", orderId: id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await pl.usePayLater(deps, { buyerId: B, orderId: id });
    await expect(pl.usePayLater(deps, { buyerId: B, orderId: id })).rejects.toThrow(/not waiting for payment/);
  });
  it("is refused when payment is being checked and after the deadline", async () => {
    await paidOrder(1);
    await approve();
    const a = await newOrder(1);
    const [req] = await store.query({ collection: "paymentRequests", where: [["orderId", a], ["currency", "USDT"]] });
    await submitPayment(deps, { buyerId: B, requestId: idOf(req!.path), transactionId: "TX-PAY-001" });
    await expect(pl.usePayLater(deps, { buyerId: B, orderId: a })).rejects.toThrow(/being checked/);
    const b = await newOrder(2);
    clock = new Date(at(601));
    await expect(pl.usePayLater(deps, { buyerId: B, orderId: b })).rejects.toThrow(/deadline/);
  });
  it("blocks a sixth unpaid order", async () => {
    await paidOrder(1);
    await approve();
    for (let i = 1; i <= 5; i++) await pl.usePayLater(deps, { buyerId: B, orderId: await newOrder(i) });
    const sixth = await newOrder(6);
    await expect(pl.usePayLater(deps, { buyerId: B, orderId: sixth })).rejects.toThrow(/already have 5 unpaid orders/);
    expect((await order(sixth)).status).toBe("awaiting_payment");
  });
  it("cannot pass the limit with two requests at once", async () => {
    await paidOrder(1);
    await approve();
    for (let i = 1; i <= 4; i++) await pl.usePayLater(deps, { buyerId: B, orderId: await newOrder(i) });
    const [x, y] = [await newOrder(5), await newOrder(6)];
    const results = await Promise.allSettled([pl.usePayLater(deps, { buyerId: B, orderId: x }), pl.usePayLater(deps, { buyerId: B, orderId: y })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await pl.buyerPayLater(deps, B)).unpaid).toBe(5);
  });
});

describe("payment clock, reminders and suspension", () => {
  async function released() {
    await paidOrder(1);
    await approve();
    const id = await newOrder(1);
    await pl.usePayLater(deps, { buyerId: B, orderId: id });
    return id;
  }
  it("starts the one-hour clock on delivery, once", async () => {
    const id = await released();
    clock = new Date(at(30));
    await deliver(id);
    const charge = (await order(id)).charge as { paymentDueAt: string };
    expect(charge.paymentDueAt).toBe(at(90));
    await deliver(id);
    expect(((await order(id)).charge as { paymentDueAt: string }).paymentDueAt).toBe(at(90));
    expect((await pl.buyerPayLater(deps, B)).next_due_at).toBe(at(90));
  });
  it("does not start a clock for orders paid in the normal way", async () => {
    await paidOrder(1);
    const o = await order("paid" + B + 1);
    await store.transaction(async (tx) => pl.prepareStartPaymentClock(tx, "x", o, at(0)).apply());
    expect(await store.get("orders/x")).toBeNull();
  });
  it("reminds 15 minutes before, once", async () => {
    const id = await released();
    clock = new Date(at(30));
    await deliver(id);
    clock = new Date(at(70));
    expect(await pl.processPaymentDues(deps)).toMatchObject({ reminded: 0 });
    clock = new Date(at(76));
    expect(await pl.processPaymentDues(deps)).toMatchObject({ reminded: 1, overdue: 0 });
    expect(await pl.processPaymentDues(deps)).toMatchObject({ reminded: 0 });
    expect((await store.query({ collection: "notifications", where: [["kind", "paylater.reminder"]] })).length).toBe(1);
  });
  it("suspends when overdue, tells the buyer and the administrator once, and blocks new use", async () => {
    const id = await released();
    clock = new Date(at(30));
    await deliver(id);
    clock = new Date(at(91));
    expect(await pl.processPaymentDues(deps)).toEqual({ reminded: 0, overdue: 1, suspended: 1 });
    expect(await pl.processPaymentDues(deps)).toEqual({ reminded: 0, overdue: 0, suspended: 0 });
    expect(await pl.buyerPayLater(deps, B)).toMatchObject({ status: "suspended", overdue: 1 });
    expect((await store.query({ collection: "notifications", where: [["audience", "admin"], ["kind", "paylater.suspended"]] })).length).toBe(1);
    await expect(pl.usePayLater(deps, { buyerId: B, orderId: await newOrder(2) })).rejects.toThrow(/not available/);
    await expect(approve()).rejects.toThrow(/overdue/);
  });
  it("does not suspend while a payment is being checked, and clears the debt once paid", async () => {
    const id = await released();
    clock = new Date(at(30));
    await deliver(id);
    const [req] = await store.query({ collection: "paymentRequests", where: [["orderId", id], ["currency", "USDT"]] });
    await submitPayment(deps, { buyerId: B, requestId: idOf(req!.path), transactionId: "TX-LATER-1" });
    clock = new Date(at(91));
    expect(await pl.processPaymentDues(deps)).toEqual({ reminded: 0, overdue: 0, suspended: 0 });
    await recordProviderTransaction(deps, { provider: "binance_pay", transactionId: "TX-LATER-1", currency: "USDT", amount: "1.56", receiver: "123456789", paidAt: at(80) });
    const [pay] = await store.query({ collection: "payments", where: [["orderId", id]] });
    expect(await verifyPendingPayment(deps, idOf(pay!.path))).toBe("settled");
    expect((await pl.buyerPayLater(deps, B)).unpaid).toBe(0);
    expect(await pl.processPaymentDues(deps)).toEqual({ reminded: 0, overdue: 0, suspended: 0 });
    expect(await pl.buyerPayLater(deps, B)).toMatchObject({ status: "approved" });
  });
  it("cancelling an unpaid pay-later order removes it from the debt", async () => {
    const id = await released();
    const { adminCancelOrder } = await import("@/features/orders-firebase/credit-admin");
    expect(await adminCancelOrder(deps, { adminId: ADMIN, orderId: id, reason: "Seller failed to deliver" })).toBe(0);
    expect((await pl.buyerPayLater(deps, B)).unpaid).toBe(0);
  });
});

describe("requests", () => {
  it("opens after a paid order, is idempotent, and the administrator can decline with a note", async () => {
    await expect(pl.buyerRequestPayLater(deps, B)).rejects.toThrow(/first paid order/);
    await paidOrder(1);
    expect(await pl.buyerPayLaterRequest(deps, B)).toMatchObject({ can_request: true, is_open: false });
    const first = await pl.buyerRequestPayLater(deps, B);
    expect(await pl.buyerRequestPayLater(deps, B)).toBe(first);
    expect(await pl.buyerPayLaterRequest(deps, B)).toMatchObject({ can_request: false, is_open: true });
    expect(await pl.adminPayLaterRequests(deps)).toEqual([expect.objectContaining({ buyer_id: B, buyer_name: "Amina Buyer", paid_orders: 1 })]);
    await expect(pl.adminDeclinePayLaterRequest(deps, { adminId: ADMIN, buyerId: B, reason: "no" })).rejects.toMatchObject({ code: "VALIDATION" });
    await pl.adminDeclinePayLaterRequest(deps, { adminId: ADMIN, buyerId: B, reason: "Please pay two more orders first" });
    expect(await pl.buyerPayLaterRequest(deps, B)).toMatchObject({ can_request: false, blocked_reason: "You can ask again 24 hours after the last answer", declined_note: "Please pay two more orders first" });
    await expect(pl.adminDeclinePayLaterRequest(deps, { adminId: ADMIN, buyerId: B, reason: "Again please" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    clock = new Date(T0.getTime() + 25 * 3_600_000);
    expect((await pl.buyerPayLaterRequest(deps, B)).can_request).toBe(true);
  });
  it("an approved request leaves the administrator's list", async () => {
    await paidOrder(1);
    await pl.buyerRequestPayLater(deps, B);
    clock = new Date(at(5));
    await approve();
    expect(await pl.adminPayLaterRequests(deps)).toEqual([]);
    expect(await pl.buyerPayLaterRequest(deps, B)).toMatchObject({ is_open: false, blocked_reason: "Pay later is already approved" });
  });
});

describe("administrator lists", () => {
  it("lists accounts and repeat buyers, suspended first, and unpaid orders", async () => {
    await paidOrder(1);
    await paidOrder(1, "b2");
    await approve();
    const id = await (async () => { const o = await newOrder(1); await pl.usePayLater(deps, { buyerId: B, orderId: o }); return o; })();
    clock = new Date(at(30));
    await deliver(id);
    const accounts = await pl.adminPayLaterAccounts(deps);
    expect(accounts.map((a) => [a.buyer_id, a.status])).toEqual([[B, "approved"], ["b2", "none"]]);
    expect(accounts[0]).toMatchObject({ unpaid: 1, outstanding_kes_cents: 20000, next_due_at: at(90), paid_orders: 1 });
    expect(await pl.adminUnpaidPayLater(deps)).toEqual([expect.objectContaining({ order_id: id, buyer_name: "Amina Buyer", amount_kes_cents: 20000, payment_due_at: at(90) })]);
  });
});
