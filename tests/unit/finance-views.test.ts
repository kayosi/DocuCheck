import { beforeEach, describe, expect, it } from "vitest";

import { adminAdjustCredit, adminRecordCashRefund, adminRecordReceipt } from "@/features/orders-firebase/credit-admin";
import { placeOrder, type Deps } from "@/features/orders-firebase/engine";
import * as fin from "@/features/orders-firebase/finance-views";
import { adminDismissMismatch, recordProviderTransaction, submitPayment, verifyPendingPayment } from "@/features/orders-firebase/payments";
import { MemoryStore } from "@/lib/store/memory";

const T0 = new Date("2026-12-26T10:00:00Z");
let clock = T0;
let store: MemoryStore;
let deps: Deps;
const at = (m: number) => new Date(T0.getTime() + m * 60_000).toISOString();
const rid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const idOf = (p: string) => p.split("/")[1]!;

async function order(n: number) {
  await store.transaction(async (tx) =>
    tx.create(`uploads/up${n}`, { buyerId: "b1", status: "verified", scanStatus: "clean", expiresAt: at(600), storagePath: `v/${n}`, originalFilename: "a.pdf", mimeType: "application/pdf", sizeBytes: 5, sha256: "x", scannedAt: at(0), orderId: null }),
  );
  const id = await placeOrder(deps, { buyerId: "b1", uploadId: `up${n}`, priceId: "p1", exchangeRateId: 5, requiresScreenshot: false, evidenceNote: "" });
  const [req] = await store.query({ collection: "paymentRequests", where: [["orderId", id], ["currency", "USDT"]] });
  return { id, requestId: idOf(req!.path) };
}

beforeEach(async () => {
  clock = T0;
  store = new MemoryStore();
  deps = { store, now: () => clock };
  await store.transaction(async (tx) => {
    tx.create("users/b1", { role: "buyer", status: "active", fullName: "Amina Buyer", email: "amina@example.com", phone: null, createdAt: at(0) });
    tx.create("users/b2", { role: "buyer", status: "active", fullName: "Brian Other", email: "brian@example.com", phone: "+254700", createdAt: at(1) });
    tx.create("serviceTypes/ai", { name: "AI check", isActive: true });
    tx.create("buyerPrices/p1", { serviceTypeId: "ai", priceKesCents: 20000, turnaroundMinutes: 120, retired: false });
    tx.create("settings/exchangeRate", { id: 5, kesPerUsdt: "129.00" });
    tx.create("paymentMethods/usdt", { retired: false, currency: "USDT", name: "Binance Pay", receiver: "123456789", instructions: "Send", provider: "binance_pay" });
  });
});

describe("queues", () => {
  it("lists pending payments with buyer and order, oldest first", async () => {
    const a = await order(1);
    clock = new Date(at(1));
    await submitPayment(deps, { buyerId: "b1", requestId: a.requestId, transactionId: "TX-A-0001" });
    const rows = await fin.listPendingPayments(store);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "pending", provider_transaction_id: "TX-A-0001", buyer: { full_name: "Amina Buyer" }, orders: { order_number: 1 } });
  });

  it("shows open mismatches until they are closed", async () => {
    const a = await order(1);
    clock = new Date(at(1));
    await submitPayment(deps, { buyerId: "b1", requestId: a.requestId, transactionId: "TX-MIS-01" });
    await recordProviderTransaction(deps, { provider: "binance_pay", transactionId: "TX-MIS-01", currency: "USDT", amount: "1.00", receiver: "123456789", paidAt: at(2) });
    const [pay] = await store.query({ collection: "payments" });
    await verifyPendingPayment(deps, idOf(pay!.path));
    expect(await fin.listOpenMismatches(store)).toHaveLength(1);
    await adminDismissMismatch(deps, { adminId: "adm", paymentId: idOf(pay!.path), note: "Refunded by hand" });
    expect(await fin.listOpenMismatches(store)).toHaveLength(0);
    const detail = await fin.getAdminPayment(store, idOf(pay!.path));
    expect(detail?.payment_reviews[0]?.note).toBe("Refunded by hand");
  });

  it("lists unclaimed records only, and finds a record by id in any letter case", async () => {
    await recordProviderTransaction(deps, { provider: "binance_pay", transactionId: "TX-FREE-01", currency: "USDT", amount: "2", receiver: "r", paidAt: at(-1) });
    await recordProviderTransaction(deps, { provider: "binance_pay", transactionId: "TX-USED-01", currency: "USDT", amount: "1.56", receiver: "123456789", paidAt: at(2) });
    const a = await order(1);
    clock = new Date(at(1));
    await submitPayment(deps, { buyerId: "b1", requestId: a.requestId, transactionId: "tx-used-01" });
    expect((await fin.listUnclaimedRecords(store)).map((r) => r.transaction_id)).toEqual(["TX-FREE-01"]);
    expect((await fin.getRecordByTransactionId(store, "tx-free-01"))?.transaction_id).toBe("TX-FREE-01");
    expect(await fin.getRecordByTransactionId(store, "nope-0000")).toBeNull();
  });

  it("pages payments and reports older ones", async () => {
    for (let i = 1; i <= 3; i++) {
      const o = await order(i);
      clock = new Date(at(i));
      await submitPayment(deps, { buyerId: "b1", requestId: o.requestId, transactionId: `TX-PAGE-${i}0` });
    }
    expect((await fin.pagePayments(store, null, 1)).payments).toHaveLength(3);
    expect((await fin.pagePayments(store, "verified", 1)).payments).toHaveLength(0);
  });
});

describe("books", () => {
  it("balances, checks pass, the journal pages with lines", async () => {
    await adminRecordReceipt(deps, { adminId: "adm", buyerId: "b1", receipt: { transactionId: "TX-RCPT-9", currency: "KES", amount: "500", receiver: "0700000000", paidAt: at(-5) }, note: "Paid outside orders" });
    await adminAdjustCredit(deps, { adminId: "adm", buyerId: "b1", amountKesCents: 1000, note: "Goodwill", requestId: rid(1) });
    await adminRecordCashRefund(deps, { adminId: "adm", buyerId: "b1", amountKesCents: 2000, method: "mpesa", reference: "REF-1234", note: "Sent by hand", requestId: rid(2) });
    expect((await fin.runLedgerCheck(store)).every((c) => c.passed)).toBe(true);
    const balances = await fin.getLedgerBalances(store);
    expect(Object.values(balances).reduce((a, b) => a + b, 0)).toBe(0);
    expect(balances.buyer_credit).toBe(-49000);
    const journal = await fin.pageJournal(store, 1);
    expect(journal.entries).toHaveLength(3);
    expect(journal.entries[0]!.ledger_lines.length).toBeGreaterThanOrEqual(2);
  });

  it("detects a credit entry missing from the journal", async () => {
    await store.transaction(async (tx) => tx.create("creditLedger/orphan", { buyerId: "b1", amountKesCents: 500, entryType: "admin_adjustment", at: at(0) }));
    const failed = (await fin.runLedgerCheck(store)).filter((c) => !c.passed).map((c) => c.check_name);
    expect(failed).toEqual(expect.arrayContaining(["credit_entries_posted", "credit_balance_matches"]));
  });
});

describe("buyers and orders", () => {
  it("finds buyers by text, or by having credit", async () => {
    await adminAdjustCredit(deps, { adminId: "adm", buyerId: "b2", amountKesCents: 700, note: "Goodwill", requestId: rid(5) });
    expect((await fin.findBuyers(store, "")).map((b) => b.buyer_id)).toEqual(["b2"]);
    expect((await fin.findBuyers(store, "AMINA")).map((b) => b.buyer_id)).toEqual(["b1"]);
    expect((await fin.findBuyers(store, "254700")).map((b) => b.buyer_id)).toEqual(["b2"]);
    expect(await fin.getBuyerName(store, "b1")).toEqual({ id: "b1", full_name: "Amina Buyer" });
    expect(await fin.getBuyerName(store, "nobody")).toBeNull();
    expect((await fin.getCreditNotes(store, "b2")).size).toBe(1);
  });

  it("loads one order with its money, payments and history", async () => {
    const a = await order(1);
    clock = new Date(at(1));
    await submitPayment(deps, { buyerId: "b1", requestId: a.requestId, transactionId: "TX-ORD-001" });
    const view = await fin.getAdminOrder(store, a.id);
    expect(view).toMatchObject({ order_number: 1, status: "awaiting_payment", service_types: { name: "AI check" }, buyer: { full_name: "Amina Buyer" }, seller: null });
    expect(view?.order_charges).toMatchObject({ price_kes_cents: 20000 });
    expect(view?.payments).toHaveLength(1);
    expect(view?.order_status_history[0]).toMatchObject({ to_status: "awaiting_payment" });
    expect(await fin.getAdminOrder(store, "missing")).toBeNull();
  });
});
