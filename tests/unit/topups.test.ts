import { beforeEach, describe, expect, it } from "vitest";

import type { Deps } from "@/features/orders-firebase/engine";
import { recordProviderTransaction } from "@/features/orders-firebase/payments";
import * as t from "@/features/orders-firebase/topups";
import { ledgerCheck } from "@/lib/store/ledger";
import { MemoryStore } from "@/lib/store/memory";

const T0 = new Date("2026-12-26T10:00:00Z");
let clock = T0;
let store: MemoryStore;
let deps: Deps;
const B = "b1";
const A = "adm";
const at = (m: number) => new Date(T0.getTime() + m * 60_000).toISOString();
const rid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const balance = async () => ((await store.get(`creditBalances/${B}`))?.balanceKesCents as number | undefined) ?? 0;
const ask = (n: number, over = {}) => t.buyerRequestTopup(deps, { buyerId: B, currency: "USDT", amount: "2.32", transactionId: `TX-TOP-${n}000`, payerNote: "", requestId: rid(n), ...over });
const fulfil = (topupId: string) => t.adminFulfilTopup(deps, { adminId: A, topupId, note: "Matched in Binance" });

beforeEach(async () => {
  clock = T0;
  store = new MemoryStore();
  deps = { store, now: () => clock };
  await store.transaction(async (tx) => {
    tx.create(`users/${B}`, { role: "buyer", status: "active", fullName: "Amina Buyer", email: "amina@example.com" });
    tx.create("settings/exchangeRate", { id: 1, kesPerUsdt: "129.00" });
  });
});

describe("requesting", () => {
  it("records a pending request, tells the admins, and is idempotent per form", async () => {
    const id = await ask(1);
    expect(await ask(1)).toBe(id);
    await expect(ask(1, { transactionId: "TX-OTHER-1" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await t.buyerTopups(deps, B))[0]).toMatchObject({ id, status: "pending", credited_kes_cents: null, claimed_amount: 2.32 });
    expect((await store.query({ collection: "notifications", where: [["kind", "payment.topup_requested"]] })).length).toBe(1);
  });
  it("validates", async () => {
    await expect(ask(1, { transactionId: "a b" })).rejects.toMatchObject({ code: "VALIDATION" });
    for (const amount of ["0", "-1", "abc", "1.123456789", ""]) await expect(ask(2, { amount })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(ask(3, { currency: "EUR" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(ask(4, { payerNote: "x".repeat(301) })).rejects.toMatchObject({ code: "VALIDATION" });
  });
  it("refuses a reused transaction id in any case, and one already used", async () => {
    await ask(1);
    await expect(ask(2, { transactionId: "tx-top-1000" })).rejects.toThrow(/already been submitted/);
    const id = await recordProviderTransaction(deps, { provider: "binance_pay", transactionId: "TX-SPENT-01", currency: "USDT", amount: "1", receiver: "r", paidAt: at(-1) });
    await store.transaction(async (tx) => tx.create(`providerTransactionUses/${id}`, { usedAs: "payment" }));
    await expect(ask(3, { transactionId: "tx-spent-01" })).rejects.toThrow(/already been used/);
  });
  it("allows three waiting and eight a day", async () => {
    for (let i = 1; i <= 3; i++) await ask(i);
    await expect(ask(4)).rejects.toMatchObject({ code: "RATE_LIMITED" });
    for (let i = 1; i <= 3; i++) {
      const [r] = (await store.query({ collection: "topupRequests", where: [["status", "pending"]], limit: 1 }));
      await t.adminRejectTopup(deps, { adminId: A, topupId: r!.path.split("/")[1]!, reason: "Nothing received" });
    }
    for (let i = 4; i <= 8; i++) { await ask(i); const [r] = await store.query({ collection: "topupRequests", where: [["status", "pending"]], limit: 1 }); await t.adminRejectTopup(deps, { adminId: A, topupId: r!.path.split("/")[1]!, reason: "Nothing received" }); }
    await expect(ask(9)).rejects.toThrow(/Too many requests today/);
    clock = new Date(T0.getTime() + 25 * 3_600_000);
    expect(await ask(9)).toBeTruthy();
  });
});

describe("deciding", () => {
  it("credits the value of the record, not the claim", async () => {
    const id = await ask(1, { amount: "999" });
    await expect(fulfil(id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await recordProviderTransaction(deps, { provider: "binance_pay", transactionId: "TX-TOP-1000", currency: "USDT", amount: "2", receiver: "123456789", paidAt: at(-1) });
    expect(await fulfil(id)).toBe(25800);
    expect(await balance()).toBe(25800);
    expect((await t.buyerTopups(deps, B))[0]).toMatchObject({ status: "credited", credited_kes_cents: 25800 });
    await expect(fulfil(id)).rejects.toThrow(/already been decided/);
    expect((await ledgerCheck(store)).ok).toBe(true);
    expect((await store.query({ collection: "notifications", where: [["kind", "payment.topup_credited"]] })).length).toBe(1);
  });
  it("credits from a receipt read by the administrator, once", async () => {
    const id = await ask(1);
    const receipt = { adminId: A, topupId: id, note: "Seen in the account", currency: "USDT", amount: "2.32", receiver: "123456789", paidAt: at(-3) };
    await expect(t.adminFulfilTopupWithReceipt(deps, { ...receipt, paidAt: at(60) })).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await t.adminFulfilTopupWithReceipt(deps, receipt)).toBe(29928);
    expect(await balance()).toBe(29928);
    const other = await ask(2);
    await recordProviderTransaction(deps, { provider: "binance_pay", transactionId: "TX-TOP-2000", currency: "USDT", amount: "1", receiver: "r", paidAt: at(-1) });
    await expect(t.adminFulfilTopupWithReceipt(deps, { ...receipt, topupId: other })).rejects.toThrow(/already exists/);
  });
  it("rejects with a reason only the buyer sees on rejection, and frees the id", async () => {
    const id = await ask(1);
    await expect(t.adminRejectTopup(deps, { adminId: A, topupId: id, reason: "no" })).rejects.toMatchObject({ code: "VALIDATION" });
    await t.adminRejectTopup(deps, { adminId: A, topupId: id, reason: "Nothing arrived in our account" });
    expect((await t.buyerTopups(deps, B))[0]).toMatchObject({ status: "rejected", decision_note: "Nothing arrived in our account" });
    await expect(t.adminRejectTopup(deps, { adminId: A, topupId: id, reason: "Again please" })).rejects.toThrow(/already been decided/);
    expect(await ask(2, { transactionId: "TX-TOP-1000" })).toBeTruthy();
  });
  it("hides the admin note on credited requests from the buyer", async () => {
    const id = await ask(1);
    await recordProviderTransaction(deps, { provider: "binance_pay", transactionId: "TX-TOP-1000", currency: "USDT", amount: "2", receiver: "r", paidAt: at(-1) });
    await fulfil(id);
    expect((await t.buyerTopups(deps, B))[0]!.decision_note).toBeNull();
  });
});

describe("administrator list", () => {
  it("shows the matching record and filters by status", async () => {
    const id = await ask(1);
    await ask(2);
    await recordProviderTransaction(deps, { provider: "binance_pay", transactionId: "TX-TOP-1000", currency: "USDT", amount: "2", receiver: "123456789", paidAt: at(-1) });
    const rows = await t.adminTopups(deps, "pending");
    expect(rows).toHaveLength(2);
    const matched = rows.find((r) => r.id === id)!;
    expect(matched).toMatchObject({ buyer_name: "Amina Buyer", buyer_email: "amina@example.com", record_amount: 2, record_currency: "USDT", record_used: false });
    expect(rows.find((r) => r.id !== id)!.record_id).toBeNull();
    await fulfil(id);
    expect((await t.adminTopups(deps, "credited")).map((r) => [r.id, r.record_used])).toEqual([[id, true]]);
    expect(await t.adminTopups(deps, "all")).toHaveLength(2);
    await expect(t.adminTopups(deps, "bogus")).rejects.toMatchObject({ code: "VALIDATION" });
  });
});
