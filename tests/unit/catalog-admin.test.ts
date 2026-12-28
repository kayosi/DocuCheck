import { beforeEach, describe, expect, it } from "vitest";

import * as admin from "@/features/orders-firebase/catalog-admin";
import { placeOrder, type Deps } from "@/features/orders-firebase/engine";
import * as views from "@/features/orders-firebase/views";
import { MemoryStore } from "@/lib/store/memory";

const T0 = new Date("2026-12-26T10:00:00Z");
let clock = T0;
let store: MemoryStore;
let deps: Deps;
const A = "adm";
const audit = async (action: string) => (await store.query({ collection: "auditLogs", where: [["action", action]] })).length;

beforeEach(() => {
  clock = T0;
  store = new MemoryStore();
  deps = { store, now: () => clock };
});

describe("check types", () => {
  it("creates one, and refuses the same code or name in any case", async () => {
    const id = await admin.createCheckType(deps, { adminId: A, code: "ai_check", name: "AI check", description: "Scan", required: ["ai_report"] });
    expect((await views.listCheckTypes(store)).map((t) => [t.id, t.name, t.required_report_kinds, t.is_active])).toEqual([[id, "AI check", ["ai_report"], true]]);
    await expect(admin.createCheckType(deps, { adminId: A, code: "other", name: "ai CHECK", description: "", required: ["ai_report"] })).rejects.toThrow(/already exists/);
    await expect(admin.createCheckType(deps, { adminId: A, code: "ai_check", name: "Different", description: "", required: ["ai_report"] })).rejects.toThrow(/already exists/);
    await expect(admin.createCheckType(deps, { adminId: A, code: "x1", name: "X1", description: "", required: [] })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(admin.createCheckType(deps, { adminId: A, code: "x1", name: "X1", description: "", required: ["a", "a"] })).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await audit("check_type.created")).toBe(1);
  });
  it("retires and reactivates, and refuses a no-op", async () => {
    const id = await admin.createCheckType(deps, { adminId: A, code: "ai", name: "AI", description: "", required: ["ai_report"] });
    await admin.setCheckTypeActive(deps, { adminId: A, serviceTypeId: id, active: false });
    expect(await views.listCheckTypes(store, { activeOnly: true })).toEqual([]);
    await expect(admin.setCheckTypeActive(deps, { adminId: A, serviceTypeId: id, active: false })).rejects.toMatchObject({ code: "CONFLICT" });
    await admin.setCheckTypeActive(deps, { adminId: A, serviceTypeId: id, active: true });
    expect(await views.listCheckTypes(store, { activeOnly: true })).toHaveLength(1);
  });
});

describe("prices", () => {
  let type: string;
  beforeEach(async () => {
    type = await admin.createCheckType(deps, { adminId: A, code: "ai", name: "AI", description: "", required: ["ai_report"] });
  });
  it("sets, replaces (keeping history) and withdraws", async () => {
    const first = await admin.setBuyerPrice(deps, { adminId: A, serviceTypeId: type, turnaroundMinutes: 120, priceKesCents: 20000 });
    await expect(admin.setBuyerPrice(deps, { adminId: A, serviceTypeId: type, turnaroundMinutes: 120, priceKesCents: 20000 })).rejects.toThrow(/already the price/);
    const second = await admin.setBuyerPrice(deps, { adminId: A, serviceTypeId: type, turnaroundMinutes: 120, priceKesCents: 25000 });
    expect((await views.listCurrentPrices(store)).map((p) => [p.id, p.price_kes_cents])).toEqual([[second, 25000]]);
    expect((await store.get(`buyerPrices/${first}`))!.retired).toBe(true);
    expect((await store.get(`buyerPrices/${first}`))!.priceKesCents).toBe(20000);
    await admin.setBuyerPrice(deps, { adminId: A, serviceTypeId: type, turnaroundMinutes: 60, priceKesCents: 30000 });
    expect(await views.listCurrentPrices(store)).toHaveLength(2);
    await admin.retireBuyerPrice(deps, { adminId: A, priceId: second });
    await expect(admin.retireBuyerPrice(deps, { adminId: A, priceId: second })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await views.listCurrentPrices(store)).toHaveLength(1);
    expect(await audit("buyer_price.set")).toBe(3);
  });
  it("validates, and refuses retired or unknown check types", async () => {
    for (const [minutes, cents] of [[14, 20000], [10081, 20000], [60, 99], [60, 10_000_001], [60.5, 200]] as const) {
      await expect(admin.setBuyerPrice(deps, { adminId: A, serviceTypeId: type, turnaroundMinutes: minutes, priceKesCents: cents })).rejects.toMatchObject({ code: "VALIDATION" });
    }
    await expect(admin.setBuyerPrice(deps, { adminId: A, serviceTypeId: "nope", turnaroundMinutes: 60, priceKesCents: 200 })).rejects.toMatchObject({ code: "VALIDATION" });
    await admin.setCheckTypeActive(deps, { adminId: A, serviceTypeId: type, active: false });
    await expect(admin.setBuyerPrice(deps, { adminId: A, serviceTypeId: type, turnaroundMinutes: 60, priceKesCents: 200 })).rejects.toMatchObject({ code: "VALIDATION" });
  });
});

describe("exchange rate", () => {
  it("appends rates with growing ids and refuses repeats and bad values", async () => {
    expect(await admin.setExchangeRate(deps, { adminId: A, kesPerUsdt: 129 })).toBe(1);
    await expect(admin.setExchangeRate(deps, { adminId: A, kesPerUsdt: 129.0 })).rejects.toThrow(/already the exchange rate/);
    expect(await admin.setExchangeRate(deps, { adminId: A, kesPerUsdt: 130.5 })).toBe(2);
    expect(await views.getCurrentExchangeRate(store)).toMatchObject({ id: 2, kes_per_usdt: 130.5 });
    expect((await store.get("exchangeRates/1"))!.kesPerUsdt).toBe("129.0000");
    for (const bad of [0.5, 100001, 129.12345, Number.NaN]) await expect(admin.setExchangeRate(deps, { adminId: A, kesPerUsdt: bad })).rejects.toMatchObject({ code: "VALIDATION" });
    expect(admin.rateText(129.1)).toBe("129.1000");
  });
});

describe("payment methods", () => {
  const method = (over = {}) => ({ adminId: A, currency: "USDT", name: "Binance Pay", receiver: "123456789", instructions: "Send USDT", provider: "binance_pay", ...over });

  it("replaces the method for a currency and validates Binance Pay", async () => {
    await admin.setPaymentMethod(deps, method());
    const second = await admin.setPaymentMethod(deps, method({ receiver: "987654321" }));
    expect((await views.listPaymentMethods(store)).map((m) => [m.id, m.receiver])).toEqual([[second, "987654321"]]);
    await admin.setPaymentMethod(deps, method({ currency: "KES", name: "M-Pesa", receiver: "0700000000", provider: "manual" }));
    expect(await views.listPaymentMethods(store)).toHaveLength(2);
    await expect(admin.setPaymentMethod(deps, method({ currency: "KES" }))).rejects.toThrow(/numeric Binance ID/);
    await expect(admin.setPaymentMethod(deps, method({ receiver: "abc" }))).rejects.toThrow(/numeric Binance ID/);
    await expect(admin.setPaymentMethod(deps, method({ name: "x" }))).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(admin.setPaymentMethod(deps, method({ provider: "paypal" }))).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("moves unpaid orders to the new details and drops a removed method", async () => {
    await admin.createCheckType(deps, { adminId: A, code: "ai", name: "AI", description: "", required: ["ai_report"] });
    const [type] = await store.query({ collection: "serviceTypes" });
    await admin.setBuyerPrice(deps, { adminId: A, serviceTypeId: type!.path.split("/")[1]!, turnaroundMinutes: 120, priceKesCents: 20000 });
    await admin.setExchangeRate(deps, { adminId: A, kesPerUsdt: 129 });
    await admin.setPaymentMethod(deps, method());
    const [price] = await store.query({ collection: "buyerPrices" });
    await store.transaction(async (tx) =>
      tx.create("uploads/u1", { buyerId: "b1", status: "verified", scanStatus: "clean", expiresAt: new Date(T0.getTime() + 9e8).toISOString(), storagePath: "v/1", originalFilename: "a.pdf", mimeType: "application/pdf", sizeBytes: 5, sha256: "x", scannedAt: T0.toISOString(), orderId: null }),
    );
    const orderId = await placeOrder(deps, { buyerId: "b1", uploadId: "u1", priceId: price!.path.split("/")[1]!, exchangeRateId: 1, requiresScreenshot: false, evidenceNote: "" });
    const live = async () => (await store.query({ collection: "paymentRequests", where: [["orderId", orderId], ["supersededAt", null]] })).map((r) => r.data.receiver);

    expect(await live()).toEqual(["123456789"]);
    await admin.setPaymentMethod(deps, method({ receiver: "555500005555" }));
    expect(await live()).toEqual(["555500005555"]);
    const [current] = await store.query({ collection: "paymentMethods", where: [["retired", false]] });
    await admin.retirePaymentMethod(deps, { adminId: A, methodId: current!.path.split("/")[1]! });
    await expect(admin.retirePaymentMethod(deps, { adminId: A, methodId: current!.path.split("/")[1]! })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await live()).toEqual([]);
    expect((await store.query({ collection: "paymentRequests", where: [["orderId", orderId]] })).length).toBe(2);
    expect(await audit("payment_method.retired")).toBe(1);
  });

  it("reopens many unpaid orders across several batches", async () => {
    await admin.setPaymentMethod(deps, method());
    await store.transaction(async (tx) => {
      tx.create("serviceTypes/s", { name: "S", isActive: true });
      for (let i = 0; i < admin.REOPEN_BATCH + 3; i++) {
        tx.create(`orders/o${i}`, { buyerId: "b1", status: "awaiting_payment", orderNumber: i, charge: { priceKesCents: 20000, creditAppliedKesCents: 0, receivedKesCents: 0, settledAt: null, voidedAt: null, kesPerUsdt: "129.0000" } });
      }
    });
    await admin.setPaymentMethod(deps, method({ receiver: "111122223333" }));
    const live = await store.query({ collection: "paymentRequests", where: [["supersededAt", null]], limit: 1000 });
    expect(live).toHaveLength(admin.REOPEN_BATCH + 3);
    expect(new Set(live.map((r) => r.data.receiver))).toEqual(new Set(["111122223333"]));
  });
});
