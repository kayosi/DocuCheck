import { beforeEach, describe, expect, it } from "vitest";

import { buyerCancelOrder, placeOrder, type Deps } from "@/features/orders-firebase/engine";
import {
  adminConfirmPayment, adminDismissMismatch, adminRejectPayment, applyCredit, recordProviderTransaction, sameAmount,
  SUBMISSIONS_PER_HOUR, submitPayment, units, verifyPendingPayment, withdrawPayment,
} from "@/features/orders-firebase/payments";
import { firestorePaymentStore } from "@/features/orders-firebase/payment-store";
import * as paymentViews from "@/features/orders-firebase/payment-views";
import { ledgerCheck, prepareCreditEntry } from "@/lib/store/ledger";
import { MemoryStore } from "@/lib/store/memory";

const T0 = new Date("2026-12-26T10:00:00Z");
let clock = T0;
let store: MemoryStore;
let deps: Deps;
const BUYER = "buyer1";
const ADMIN = "admin1";
const at = (m: number) => new Date(T0.getTime() + m * 60_000);

type Request = { id: string; currency: string; amount: string; settlesKesCents: number };

async function newOrder(n = 1) {
  const upload = `up${n}`;
  await store.transaction(async (tx) =>
    tx.create(`uploads/${upload}`, {
      buyerId: BUYER, status: "verified", scanStatus: "clean", expiresAt: at(600).toISOString(), storagePath: `v/${upload}`,
      originalFilename: "a.pdf", mimeType: "application/pdf", sizeBytes: 5, sha256: "x", scannedAt: T0.toISOString(), orderId: null,
    }),
  );
  return placeOrder(deps, { buyerId: BUYER, uploadId: upload, priceId: "p1", exchangeRateId: 5, requiresScreenshot: false, evidenceNote: "" });
}
async function requests(orderId: string): Promise<Request[]> {
  const found = await store.query({ collection: "paymentRequests", where: [["orderId", orderId], ["supersededAt", null]] });
  return found.map((r) => ({ id: r.path.split("/")[1]!, ...r.data })) as unknown as Request[];
}
const usdtRequest = async (orderId: string) => (await requests(orderId)).find((r) => r.currency === "USDT")!;
const order = async (id: string) => (await store.get(`orders/${id}`))!;
const record = (tx: string, over = {}) => ({
  provider: "binance_pay" as const, transactionId: tx, currency: "USDT", amount: "1.56", receiver: "123456789", paidAt: at(2).toISOString(), ...over,
});
async function submitted(orderId: string, tx: string) {
  clock = at(1);
  expect(await submitPayment(deps, { buyerId: BUYER, requestId: (await usdtRequest(orderId)).id, transactionId: tx })).toBe("submitted");
  return (await store.query({ collection: "payments", where: [["orderId", orderId]] })).at(-1)!.path.split("/")[1]!;
}

beforeEach(async () => {
  clock = T0;
  store = new MemoryStore();
  deps = { store, now: () => clock };
  await store.transaction(async (tx) => {
    tx.create("serviceTypes/ai", { name: "AI", isActive: true });
    tx.create("buyerPrices/p1", { serviceTypeId: "ai", priceKesCents: 20000, turnaroundMinutes: 120, retired: false });
    tx.create("settings/exchangeRate", { id: 5, kesPerUsdt: "129.00" });
    tx.create("paymentMethods/usdt", { retired: false, currency: "USDT", name: "Binance Pay", receiver: "123456789", instructions: "Send USDT", provider: "binance_pay" });
    tx.create("paymentMethods/mpesa", { retired: false, currency: "KES", name: "M-Pesa", receiver: "0700000000", instructions: "Send KES", provider: "manual" });
  });
});

describe("decimals", () => {
  it("compares amounts exactly", () => {
    expect(sameAmount("1.56", "1.560000")).toBe(true);
    expect(sameAmount("1.56", "1.57")).toBe(false);
    expect(() => units("1.2.3")).toThrow();
    expect(() => units("-1")).toThrow();
  });
});

describe("payment requests", () => {
  it("gives one request per method with the amount in that currency", async () => {
    const id = await newOrder();
    const rs = await requests(id);
    expect(rs.map((r) => [r.currency, r.amount, r.settlesKesCents]).sort()).toEqual([["KES", "200.00", 20000], ["USDT", "1.56", 20000]]);
  });
  it("supersedes every request when the order is cancelled", async () => {
    const id = await newOrder();
    await buyerCancelOrder(deps, BUYER, id);
    expect(await requests(id)).toEqual([]);
  });
});

describe("submitting and verifying", () => {
  it("verifies against a provider record, releases the order and balances the books", async () => {
    const id = await newOrder();
    const pay = await submitted(id, "TX-0001");
    await recordProviderTransaction(deps, record("TX-0001"));
    expect(await verifyPendingPayment(deps, pay)).toBe("released");
    expect(await order(id)).toMatchObject({ status: "available", accessBasis: "verified_payment" });
    expect((await order(id)).charge).toMatchObject({ settledAt: clock.toISOString(), receivedKesCents: 20000 });
    expect(await store.get(`payments/${pay}`)).toMatchObject({ status: "verified", receivedAmount: "1.56", verificationSource: "provider_record" });
    expect(await requests(id)).toEqual([]);
    expect((await ledgerCheck(store)).ok).toBe(true);
    expect((await store.get(`orderAccounts/${id}`))!.balances).toMatchObject({ cash: 20000, order_funds: -20000 });
    const history = await store.query({ collection: `orders/${id}/history` });
    expect(history.map((h) => h.data.to)).toEqual(["awaiting_payment", "available"]);
  });

  it("does nothing when the provider has no record yet", async () => {
    const id = await newOrder();
    const pay = await submitted(id, "TX-0002");
    expect(await verifyPendingPayment(deps, pay)).toBe("not_found");
    expect(await order(id)).toMatchObject({ status: "awaiting_payment" });
    expect(await verifyPendingPayment(deps, pay)).toBe("not_found");
  });

  it("never unlocks the order on a mismatch, whatever differs", async () => {
    let n = 100;
    for (const [over, field] of [
      [{ amount: "1.50" }, "amount"], [{ currency: "KES" }, "currency"], [{ receiver: "999999999" }, "receiving account"],
      [{ paidAt: at(-30).toISOString() }, "payment time"],
    ] as const) {
      const id = await newOrder(n++);
      const tx = `TX-MIS-${n}`;
      const pay = await submitted(id, tx);
      await recordProviderTransaction(deps, record(tx, over));
      expect(await verifyPendingPayment(deps, pay)).toBe("mismatch");
      expect(await order(id)).toMatchObject({ status: "awaiting_payment", accessBasis: null });
      expect((await store.get(`payments/${pay}`))!.failureReason).toContain(field);
    }
  });

  it("uses a transaction once: a second order cannot reuse it", async () => {
    const a = await newOrder(1);
    const pay = await submitted(a, "TX-SHARED");
    await recordProviderTransaction(deps, record("TX-SHARED"));
    await verifyPendingPayment(deps, pay);
    const b = await newOrder(2);
    expect(await submitPayment(deps, { buyerId: BUYER, requestId: (await usdtRequest(b)).id, transactionId: "tx-shared" })).toBe("duplicate");
    expect((await store.query({ collection: "auditLogs", where: [["action", "payment.duplicate_attempt"]] })).length).toBe(1);
    expect(await order(b)).toMatchObject({ status: "awaiting_payment" });
  });

  it("refuses a second submission while one is pending, and treats a repeat as the same", async () => {
    const id = await newOrder();
    await submitted(id, "TX-0003");
    const req = (await usdtRequest(id)).id;
    expect(await submitPayment(deps, { buyerId: BUYER, requestId: req, transactionId: "tx-0003" })).toBe("submitted");
    await expect(submitPayment(deps, { buyerId: BUYER, requestId: req, transactionId: "TX-OTHER" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await store.query({ collection: "payments" })).length).toBe(1);
  });

  it("only lets the owner submit, and checks the id format", async () => {
    const id = await newOrder();
    const req = (await usdtRequest(id)).id;
    await expect(submitPayment(deps, { buyerId: "intruder", requestId: req, transactionId: "TX-0004" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(submitPayment(deps, { buyerId: BUYER, requestId: req, transactionId: "a b" })).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("limits submissions per hour, counting duplicate attempts", async () => {
    const used = await newOrder(1);
    const pay = await submitted(used, "TX-TAKEN");
    await recordProviderTransaction(deps, record("TX-TAKEN"));
    await verifyPendingPayment(deps, pay);
    const id = await newOrder(2);
    const req = (await usdtRequest(id)).id;
    for (let i = 0; i < SUBMISSIONS_PER_HOUR - 1; i++) {
      expect(await submitPayment(deps, { buyerId: BUYER, requestId: req, transactionId: "TX-TAKEN" })).toBe("duplicate");
    }
    await expect(submitPayment(deps, { buyerId: BUYER, requestId: req, transactionId: "TX-TAKEN" })).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });

  it("lets a buyer withdraw a mistyped id and submit the right one", async () => {
    const id = await newOrder();
    const pay = await submitted(id, "TX-WRONG");
    await expect(withdrawPayment(deps, "intruder", pay)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await withdrawPayment(deps, BUYER, pay);
    await expect(withdrawPayment(deps, BUYER, pay)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await submitPayment(deps, { buyerId: BUYER, requestId: (await usdtRequest(id)).id, transactionId: "TX-WRONG" })).toBe("submitted");
  });

  it("refunds as credit when payment is confirmed after the deadline", async () => {
    const id = await newOrder();
    const pay = await submitted(id, "TX-LATE");
    await recordProviderTransaction(deps, record("TX-LATE"));
    clock = at(121);
    expect(await verifyPendingPayment(deps, pay)).toBe("cancelled_late");
    expect(await order(id)).toMatchObject({ status: "cancelled" });
    expect((await store.get(`creditBalances/${BUYER}`))!.balanceKesCents).toBe(20000);
    expect((await ledgerCheck(store)).ok).toBe(true);
  });
});

describe("administrator", () => {
  const exact = (over = {}) => ({ currency: "USDT", amount: "1.56", receiver: "123456789", paidAt: at(2).toISOString(), ...over });

  it("confirms from details read in the receiving account, and records the source", async () => {
    const id = await newOrder();
    const pay = await submitted(id, "TX-MANUAL");
    expect(await adminConfirmPayment(deps, { adminId: ADMIN, paymentId: pay, details: exact() })).toBe("released");
    expect(await store.get(`payments/${pay}`)).toMatchObject({ status: "verified", verificationSource: "admin_manual", verifiedBy: ADMIN });
    expect((await store.query({ collection: "providerTransactions" }))[0]!.data).toMatchObject({ source: "admin_manual", recordedBy: ADMIN });
    expect((await store.query({ collection: "auditLogs", where: [["action", "payment.reviewed"]] })).length).toBe(1);
    expect((await ledgerCheck(store)).ok).toBe(true);
  });

  it("does not confirm details that differ, unless it records the mismatch", async () => {
    const id = await newOrder();
    const pay = await submitted(id, "TX-DIFF");
    await expect(adminConfirmPayment(deps, { adminId: ADMIN, paymentId: pay, details: exact({ amount: "1.00" }) })).rejects.toThrow(/amount/);
    expect(await order(id)).toMatchObject({ status: "awaiting_payment" });
    expect(await adminConfirmPayment(deps, { adminId: ADMIN, paymentId: pay, details: exact({ amount: "1.00" }), recordMismatch: true })).toBe("mismatch");
    expect(await order(id)).toMatchObject({ status: "awaiting_payment" });
    await adminDismissMismatch(deps, { adminId: ADMIN, paymentId: pay, note: "Buyer paid less; refunded by hand" });
    await expect(adminDismissMismatch(deps, { adminId: ADMIN, paymentId: pay, note: "Again please" })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("asks for details when there is no record, and rejects a used record", async () => {
    const id = await newOrder(1);
    const pay = await submitted(id, "TX-NONE");
    await expect(adminConfirmPayment(deps, { adminId: ADMIN, paymentId: pay })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(adminConfirmPayment(deps, { adminId: ADMIN, paymentId: pay, details: exact({ paidAt: at(10).toISOString() }) })).rejects.toThrow(/future/);

    await recordProviderTransaction(deps, record("TX-NONE"));
    await expect(adminConfirmPayment(deps, { adminId: ADMIN, paymentId: pay, details: exact({ amount: "9" }) })).rejects.toThrow(/different details/);
    await adminConfirmPayment(deps, { adminId: ADMIN, paymentId: pay });
    await expect(adminConfirmPayment(deps, { adminId: ADMIN, paymentId: pay })).rejects.toThrow(/already been decided/);
  });

  it("rejects with a reason the buyer is told, and frees the transaction id", async () => {
    const id = await newOrder();
    const pay = await submitted(id, "TX-REJ");
    await expect(adminRejectPayment(deps, { adminId: ADMIN, paymentId: pay, reason: "no" })).rejects.toMatchObject({ code: "VALIDATION" });
    await adminRejectPayment(deps, { adminId: ADMIN, paymentId: pay, reason: "Nothing arrived in our account" });
    const notes = await store.query({ collection: "notifications", where: [["kind", "payment.failed"]] });
    expect(notes[0]!.data.body).toBe("Nothing arrived in our account");
    expect(await submitPayment(deps, { buyerId: BUYER, requestId: (await usdtRequest(id)).id, transactionId: "TX-REJ" })).toBe("submitted");
  });
});

describe("website credit", () => {
  async function credit(cents: number) {
    await store.transaction(async (tx) => {
      const e = await prepareCreditEntry(tx, { buyerId: BUYER, amountKesCents: cents, entryType: "admin_adjustment", note: "test", createdBy: ADMIN, idempotencyKey: `adj:${cents}`, at: clock.toISOString() });
      e.apply();
    });
  }
  const balance = async () => ((await store.get(`creditBalances/${BUYER}`))?.balanceKesCents as number | undefined) ?? 0;

  it("part-pays with credit and updates what is still due", async () => {
    const id = await newOrder();
    await credit(5000);
    expect(await applyCredit(deps, { buyerId: BUYER, orderId: id, amountKesCents: 5000 })).toBe("applied");
    expect(await balance()).toBe(0);
    expect((await order(id)).charge).toMatchObject({ creditAppliedKesCents: 5000 });
    expect((await requests(id)).map((r) => r.settlesKesCents)).toEqual([15000, 15000]);
    expect(await order(id)).toMatchObject({ status: "awaiting_payment" });
  });

  it("pays in full with credit, releases the order, and keeps the change", async () => {
    const id = await newOrder();
    await credit(30000);
    expect(await applyCredit(deps, { buyerId: BUYER, orderId: id, amountKesCents: 20000 })).toBe("released");
    expect(await balance()).toBe(10000);
    expect(await order(id)).toMatchObject({ status: "available", accessBasis: "website_credit" });
    expect((await ledgerCheck(store)).ok).toBe(true);
  });

  it("refuses a changed amount, no credit, another buyer's order and a payment in progress", async () => {
    const id = await newOrder();
    await expect(applyCredit(deps, { buyerId: BUYER, orderId: id, amountKesCents: 100 })).rejects.toThrow(/no website credit/);
    await credit(5000);
    await expect(applyCredit(deps, { buyerId: BUYER, orderId: id, amountKesCents: 4000 })).rejects.toThrow(/amount has changed/);
    await expect(applyCredit(deps, { buyerId: "intruder", orderId: id, amountKesCents: 5000 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await submitted(id, "TX-PEND");
    await expect(applyCredit(deps, { buyerId: BUYER, orderId: id, amountKesCents: 5000 })).rejects.toThrow(/being checked/);
    expect(await balance()).toBe(5000);
  });

  it("cannot spend the same credit twice, even when submitted twice at once", async () => {
    const id = await newOrder();
    await credit(5000);
    const results = await Promise.allSettled([
      applyCredit(deps, { buyerId: BUYER, orderId: id, amountKesCents: 5000 }),
      applyCredit(deps, { buyerId: BUYER, orderId: id, amountKesCents: 5000 }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await balance()).toBe(0);
  });

  it("returns spent credit when the order is cancelled", async () => {
    const id = await newOrder();
    await credit(5000);
    await applyCredit(deps, { buyerId: BUYER, orderId: id, amountKesCents: 5000 });
    expect(await buyerCancelOrder(deps, BUYER, id)).toEqual({ creditedKesCents: 5000 });
    expect(await balance()).toBe(5000);
    expect((await ledgerCheck(store)).ok).toBe(true);
  });
});

describe("payment checking store and buyer views", () => {
  it("throttles provider calls, finds pending payments and verifies through the store", async () => {
    const id = await newOrder();
    const pay = await submitted(id, "TX-STORE");
    const ps = firestorePaymentStore(deps);
    expect(await ps.listPending("binance_pay")).toEqual([{ id: pay, orderedAt: T0 }]);
    expect(await ps.claimSync("binance_pay", 20)).toBe(true);
    expect(await ps.claimSync("binance_pay", 20)).toBe(false);
    clock = at(2);
    expect(await ps.claimSync("binance_pay", 20)).toBe(true);
    await ps.saveRecord("binance_pay", { transactionId: "TX-STORE", currency: "USDT", amount: "1.56", receiver: "123456789", paidAt: at(2), payerName: null });
    await ps.saveRecord("binance_pay", { transactionId: "tx-store", currency: "USDT", amount: "9.99", receiver: "x", paidAt: at(2), payerName: null });
    expect(await ps.verify(pay)).toBe("released");
    await ps.finishSync("binance_pay", { recordCount: 2 });
    expect((await store.get("providerSync/binance_pay"))!.lastRecordCount).toBe(2);
  });

  it("shows the buyer only their own instructions, payments and credit", async () => {
    const id = await newOrder();
    await submitted(id, "TX-VIEW");
    const keys = (o: object) => Object.keys(o).sort();
    expect(await paymentViews.listPaymentRequests(store, "intruder", id)).toEqual([]);
    const rs = await paymentViews.listPaymentRequests(store, BUYER, id);
    expect(keys(rs[0]!)).toEqual(["amount", "created_at", "currency", "id", "instructions", "method_name", "provider", "receiver", "settles_kes_cents", "superseded_at"]);
    const ps = await paymentViews.listBuyerPayments(store, BUYER, id);
    expect(keys(ps[0]!)).toEqual(["created_at", "currency", "evidence_storage_path", "expected_amount", "failure_reason", "id", "order_id", "orders", "provider", "provider_transaction_id", "status", "verified_at"]);
    expect(await paymentViews.listBuyerPayments(store, "intruder")).toEqual([]);
    expect(await paymentViews.countPendingPayments(store)).toBe(1);
    expect(await paymentViews.getBuyerCreditBalance(store, BUYER)).toBe(0);
    expect(await paymentViews.listCreditEntries(store, BUYER)).toEqual([]);
  });
});
