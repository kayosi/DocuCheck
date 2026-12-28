import { beforeEach, describe, expect, it } from "vitest";

import { placeOrder, type Deps } from "@/features/orders-firebase/engine";
import {
  adminAdjustCredit, adminCancelOrder, adminCreditRecord, adminRecordCashRefund, adminRecordReceipt, quoteRecordCredit, valueKesCents,
} from "@/features/orders-firebase/credit-admin";
import { recordProviderTransaction, submitPayment, verifyPendingPayment } from "@/features/orders-firebase/payments";
import { ledgerCheck } from "@/lib/store/ledger";
import { MemoryStore } from "@/lib/store/memory";

const T0 = new Date("2026-12-26T10:00:00Z");
let clock = T0;
let store: MemoryStore;
let deps: Deps;
const BUYER = "buyer1";
const ADMIN = "admin1";
const at = (m: number) => new Date(T0.getTime() + m * 60_000).toISOString();
const rid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const balance = async () => ((await store.get(`creditBalances/${BUYER}`))?.balanceKesCents as number | undefined) ?? 0;
const receipt = (over = {}) => ({ transactionId: "TX-RCPT-1", currency: "USDT", amount: "10", receiver: "123456789", paidAt: at(-5), ...over });

async function newOrder(n = 1) {
  await store.transaction(async (tx) =>
    tx.create(`uploads/up${n}`, {
      buyerId: BUYER, status: "verified", scanStatus: "clean", expiresAt: at(600), storagePath: `v/${n}`, originalFilename: "a.pdf",
      mimeType: "application/pdf", sizeBytes: 5, sha256: "x", scannedAt: at(0), orderId: null,
    }),
  );
  return placeOrder(deps, { buyerId: BUYER, uploadId: `up${n}`, priceId: "p1", exchangeRateId: 5, requiresScreenshot: false, evidenceNote: "" });
}

beforeEach(async () => {
  clock = T0;
  store = new MemoryStore();
  deps = { store, now: () => clock };
  await store.transaction(async (tx) => {
    tx.create(`users/${BUYER}`, { role: "buyer", status: "active" });
    tx.create("users/seller1", { role: "seller", status: "active" });
    tx.create("serviceTypes/ai", { name: "AI", isActive: true });
    tx.create("buyerPrices/p1", { serviceTypeId: "ai", priceKesCents: 20000, turnaroundMinutes: 120, retired: false });
    tx.create("settings/exchangeRate", { id: 5, kesPerUsdt: "129.00" });
    tx.create("paymentMethods/usdt", { retired: false, currency: "USDT", name: "Binance Pay", receiver: "123456789", instructions: "Send", provider: "binance_pay" });
  });
});

describe("value", () => {
  it("rounds down in exact arithmetic", () => {
    expect(valueKesCents("KES", "200.005", "129")).toBe(20000);
    expect(valueKesCents("USDT", "1.56", "129.00")).toBe(20124);
    expect(valueKesCents("USDT", "0.00001", "129")).toBe(0);
    expect(valueKesCents("EUR", "1", "129")).toBeNull();
  });
});

describe("adjust credit", () => {
  it("adds, removes, and a repeated form changes nothing", async () => {
    await adminAdjustCredit(deps, { adminId: ADMIN, buyerId: BUYER, amountKesCents: 5000, note: "Goodwill", requestId: rid(1) });
    await adminAdjustCredit(deps, { adminId: ADMIN, buyerId: BUYER, amountKesCents: 5000, note: "Goodwill", requestId: rid(1) });
    expect(await balance()).toBe(5000);
    await expect(adminAdjustCredit(deps, { adminId: ADMIN, buyerId: BUYER, amountKesCents: 6000, note: "Goodwill", requestId: rid(1) })).rejects.toMatchObject({ code: "CONFLICT" });
    await adminAdjustCredit(deps, { adminId: ADMIN, buyerId: BUYER, amountKesCents: -2000, note: "Correction", requestId: rid(2) });
    expect(await balance()).toBe(3000);
    expect((await ledgerCheck(store)).ok).toBe(true);
    expect((await store.query({ collection: "auditLogs", where: [["action", "credit.adjusted"]] })).length).toBe(2);
  });
  it("refuses overdrawing, bad notes, non-buyers and huge amounts", async () => {
    await expect(adminAdjustCredit(deps, { adminId: ADMIN, buyerId: BUYER, amountKesCents: -1, note: "Correction", requestId: rid(3) })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(adminAdjustCredit(deps, { adminId: ADMIN, buyerId: BUYER, amountKesCents: 100, note: "no", requestId: rid(4) })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(adminAdjustCredit(deps, { adminId: ADMIN, buyerId: "seller1", amountKesCents: 100, note: "Goodwill", requestId: rid(5) })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(adminAdjustCredit(deps, { adminId: ADMIN, buyerId: BUYER, amountKesCents: 10_000_001, note: "Goodwill", requestId: rid(6) })).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await balance()).toBe(0);
  });
});

describe("cash refund", () => {
  const refund = (over = {}) => ({ adminId: ADMIN, buyerId: BUYER, amountKesCents: 3000, method: "mpesa", reference: "MPESA-REF-1", note: "Sent by hand", requestId: rid(10), ...over });
  beforeEach(async () => {
    await adminAdjustCredit(deps, { adminId: ADMIN, buyerId: BUYER, amountKesCents: 5000, note: "Seed credit", requestId: rid(9) });
  });
  it("records once and reduces credit", async () => {
    await adminRecordCashRefund(deps, refund());
    await adminRecordCashRefund(deps, refund());
    expect(await balance()).toBe(2000);
    expect((await ledgerCheck(store)).ok).toBe(true);
  });
  it("refuses a reused reference, an overdraw and a bad method", async () => {
    await adminRecordCashRefund(deps, refund());
    await expect(adminRecordCashRefund(deps, refund({ requestId: rid(11), reference: "mpesa-ref-1", amountKesCents: 100 }))).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(adminRecordCashRefund(deps, refund({ requestId: rid(12), reference: "OTHER-REF", amountKesCents: 5000 }))).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(adminRecordCashRefund(deps, refund({ requestId: rid(13), reference: "OTHER-REF", method: "paypal" }))).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await balance()).toBe(2000);
  });
});

describe("credit a record", () => {
  it("records a receipt and credits it at today's rate, once", async () => {
    expect(await adminRecordReceipt(deps, { adminId: ADMIN, buyerId: BUYER, receipt: receipt(), note: "Paid outside any order" })).toBe(129000);
    expect(await balance()).toBe(129000);
    await expect(adminRecordReceipt(deps, { adminId: ADMIN, buyerId: BUYER, receipt: receipt({ transactionId: "tx-rcpt-1" }), note: "Paid outside any order" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await ledgerCheck(store)).ok).toBe(true);
  });
  it("validates the receipt", async () => {
    for (const over of [{ transactionId: "a b" }, { amount: "0" }, { currency: "EUR" }, { paidAt: at(60) }, { receiver: "x" }]) {
      await expect(adminRecordReceipt(deps, { adminId: ADMIN, buyerId: BUYER, receipt: receipt(over), note: "Paid outside any order" })).rejects.toMatchObject({ code: "VALIDATION" });
    }
  });
  it("credits an unmatched provider record, never one an order used, never twice", async () => {
    const id = await recordProviderTransaction(deps, { provider: "binance_pay", transactionId: "TX-STRAY", currency: "USDT", amount: "2", receiver: "123456789", paidAt: at(-1) });
    expect(await quoteRecordCredit(deps, id, BUYER)).toBe(25800);
    expect(await adminCreditRecord(deps, { adminId: ADMIN, recordId: id, buyerId: BUYER, note: "Wrong amount sent" })).toBe(25800);
    await expect(adminCreditRecord(deps, { adminId: ADMIN, recordId: id, buyerId: BUYER, note: "Wrong amount sent" })).rejects.toThrow(/already been used/);

    const order = await newOrder();
    const [req] = await store.query({ collection: "paymentRequests", where: [["orderId", order], ["currency", "USDT"]] });
    clock = new Date(T0.getTime() + 60_000);
    await submitPayment(deps, { buyerId: BUYER, requestId: req!.path.split("/")[1]!, transactionId: "TX-PAID" });
    const paid = await recordProviderTransaction(deps, { provider: "binance_pay", transactionId: "TX-PAID", currency: "USDT", amount: "1.56", receiver: "123456789", paidAt: new Date(clock.getTime() + 60_000).toISOString() });
    await expect(adminCreditRecord(deps, { adminId: ADMIN, recordId: paid, buyerId: BUYER, note: "Should wait for decision" })).rejects.toThrow(/waiting to be checked/);
    const [pay] = await store.query({ collection: "payments", where: [["orderId", order]] });
    clock = new Date(T0.getTime() + 3 * 60_000);
    await verifyPendingPayment(deps, pay!.path.split("/")[1]!);
    await expect(adminCreditRecord(deps, { adminId: ADMIN, recordId: paid, buyerId: BUYER, note: "Already used for order" })).rejects.toThrow(/already been used/);
    expect((await ledgerCheck(store)).ok).toBe(true);
  });
});

describe("admin cancel", () => {
  it("cancels an unpaid order with nothing to credit", async () => {
    const id = await newOrder();
    expect(await adminCancelOrder(deps, { adminId: ADMIN, orderId: id, reason: "Buyer asked by chat" })).toBe(0);
    expect((await store.get(`orders/${id}`))!.status).toBe("cancelled");
    await expect(adminCancelOrder(deps, { adminId: ADMIN, orderId: id, reason: "Buyer asked by chat" })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("credits paid orders in full and refuses while a payment is pending", async () => {
    const id = await newOrder();
    await adminAdjustCredit(deps, { adminId: ADMIN, buyerId: BUYER, amountKesCents: 20000, note: "Seed credit", requestId: rid(20) });
    const { applyCredit, submitPayment: submit } = await import("@/features/orders-firebase/payments");
    expect(await applyCredit(deps, { buyerId: BUYER, orderId: id, amountKesCents: 20000 })).toBe("released");
    expect(await adminCancelOrder(deps, { adminId: ADMIN, orderId: id, reason: "Seller failed to deliver" })).toBe(20000);
    expect(await balance()).toBe(20000);
    expect((await ledgerCheck(store)).ok).toBe(true);
    expect(submit).toBeTypeOf("function");

    const pending = await newOrder(2);
    const [req] = await store.query({ collection: "paymentRequests", where: [["orderId", pending], ["currency", "USDT"]] });
    await submit(deps, { buyerId: BUYER, requestId: req!.path.split("/")[1]!, transactionId: "TX-HOLD" });
    await expect(adminCancelOrder(deps, { adminId: ADMIN, orderId: pending, reason: "Cancel while waiting" })).rejects.toThrow(/pending payment/);
  });
  it("needs a real note and an existing order", async () => {
    await expect(adminCancelOrder(deps, { adminId: ADMIN, orderId: "nope", reason: "Reason here" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(adminCancelOrder(deps, { adminId: ADMIN, orderId: "nope", reason: "x" })).rejects.toMatchObject({ code: "VALIDATION" });
  });
});
