import { beforeEach, describe, expect, it } from "vitest";

import { bookOrder, placeOrder, processOrderDeadline, type Deps } from "@/features/orders-firebase/engine";
import * as views from "@/features/orders-firebase/views";
import { sweepDeadlines } from "@/features/orders-firebase/sweep";
import { MemoryStore } from "@/lib/store/memory";

const T0 = new Date("2026-12-26T10:00:00Z");
let clock = T0;
let store: MemoryStore;
let deps: Deps;
const BUYER = "11111111-1111-4111-8111-111111111111";
const S1 = "seller1";
const at = (m: number) => new Date(T0.getTime() + m * 60_000);
const keys = (o: object) => Object.keys(o).sort();

async function upload(id: string) {
  await store.transaction(async (tx) =>
    tx.create(`uploads/${id}`, {
      buyerId: BUYER, status: "verified", scanStatus: "clean", expiresAt: at(60).toISOString(), storagePath: `vault/${id}`,
      originalFilename: "My Secret Essay.docx", mimeType: "m", sizeBytes: 10, sha256: "x", scannedAt: T0.toISOString(), orderId: null,
    }),
  );
}
async function placed(id = "u1") {
  await upload(id);
  return placeOrder(deps, { buyerId: BUYER, uploadId: id, priceId: "p1", exchangeRateId: 5, requiresScreenshot: true, evidenceNote: "Check chapter 2" });
}
async function release(orderId: string) {
  await store.transaction(async (tx) => {
    const o = (await tx.get(`orders/${orderId}`))!;
    tx.update(`orders/${orderId}`, { status: "available", accessBasis: "payment", charge: { ...(o.charge as object), receivedKesCents: 20000, settledAt: T0.toISOString() } });
  });
}

beforeEach(async () => {
  clock = T0;
  store = new MemoryStore();
  deps = { store, now: () => clock };
  await store.transaction(async (tx) => {
    tx.create("serviceTypes/ai", { name: "AI report", description: "d", requiredReportKinds: ["ai"], isActive: true });
    tx.create("serviceTypes/old", { name: "Retired", isActive: false });
    tx.create("buyerPrices/p1", { serviceTypeId: "ai", priceKesCents: 20000, turnaroundMinutes: 120, retired: false });
    tx.create("buyerPrices/p0", { serviceTypeId: "ai", priceKesCents: 90000, turnaroundMinutes: 30, retired: false });
    tx.create("buyerPrices/p9", { serviceTypeId: "ai", priceKesCents: 1, turnaroundMinutes: 5, retired: true });
    tx.create("settings/exchangeRate", { id: 5, kesPerUsdt: "129.00", createdAt: T0.toISOString() });
    tx.create("settings/marketplace", { bookingOpen: true });
    tx.create("paymentMethods/m1", { retired: false, currency: "USDT", name: "Binance", receiver: "r", instructions: "i", provider: "manual" });
    tx.create(`sellers/${S1}`, { status: "active", deliveryMinutes: 30 });
    tx.create(`sellerRates/r1`, { sellerId: S1, serviceTypeId: "ai", status: "approved", rateKesCents: 8000 });
  });
});

describe("catalogue", () => {
  it("lists active check types, current prices by turnaround, the rate and payment methods", async () => {
    expect((await views.listCheckTypes(store, { activeOnly: true })).map((t) => t.name)).toEqual(["AI report"]);
    expect(keys((await views.listCheckTypes(store))[0]!)).toEqual(["description", "id", "is_active", "name", "required_report_kinds"]);
    const prices = await views.listCurrentPrices(store);
    expect(prices.map((p) => p.turnaround_minutes)).toEqual([30, 120]);
    expect(keys(prices[0]!)).toEqual(["id", "price_kes_cents", "service_type_id", "service_types", "turnaround_minutes"]);
    expect(await views.getCurrentExchangeRate(store)).toEqual({ id: 5, kes_per_usdt: 129, created_at: T0.toISOString() });
    expect(keys((await views.listPaymentMethods(store))[0]!)).toEqual(["created_at", "currency", "id", "instructions", "name", "provider", "receiver"]);
  });
});

describe("buyer views", () => {
  it("lists, pages and counts only the buyer's own orders", async () => {
    const a = await placed("u1");
    await placed("u2");
    await store.transaction(async (tx) => tx.create("orders/foreign", { orderNumber: 99, buyerId: "someone", status: "available", createdAt: T0.toISOString() }));
    const list = await views.listBuyerOrders(store, BUYER);
    expect(list).toHaveLength(2);
    expect(keys(list[0]!)).toEqual(["buyer_deadline_at", "created_at", "id", "order_charges", "order_number", "service_types", "status"]);
    expect(list[0]!.order_charges).toEqual({ price_kes_cents: 20000, price_usdt: "1.56" });
    const open = await views.pageBuyerOrders(store, BUYER, "open", 1, 1);
    expect(open.orders).toHaveLength(1);
    expect(open.hasOlder).toBe(true);
    expect(open.orders[0]!.order_number).toBe(2);
    expect((await views.pageBuyerOrders(store, BUYER, "past", 1)).orders).toHaveLength(0);
    expect(await views.countOpenBuyerOrders(store, BUYER)).toBe(2);
    expect(a).toBeTruthy();
  });

  it("returns an order only to its buyer, with the shape the page reads", async () => {
    const id = await placed();
    expect(await views.getBuyerOrder(store, "intruder", id)).toBeNull();
    const order = (await views.getBuyerOrder(store, BUYER, id))!;
    expect(keys(order)).toEqual([
      "buyer_deadline_at", "cancellation_reason", "cancelled_at", "completed_at", "created_at", "delivered_at", "evidence_note", "id",
      "order_charges", "order_number", "payments", "requires_screenshot", "review_ends_at", "service_types", "status", "turnaround_minutes",
    ]);
    expect(keys(order.order_charges!)).toEqual(["credit_applied_kes_cents", "kes_per_usdt", "payment_due_at", "price_kes_cents", "price_usdt", "settled_at", "voided_at"]);
    expect(order.service_types).toEqual({ name: "AI report", required_report_kinds: ["ai"] });
    expect(await views.getOrderTimeline(store, id)).toEqual([{ created_at: T0.toISOString(), to_status: "awaiting_payment" }]);
  });

  it("finds a buyer's document only for the buyer", async () => {
    const id = await placed();
    const [doc] = await store.query({ collection: "documents", where: [["orderId", id]] });
    const docId = doc!.path.split("/")[1]!;
    expect(await views.findBuyerDocument(store, "intruder", id, docId)).toBeNull();
    expect(await views.findBuyerDocument(store, BUYER, "other-order", docId)).toBeNull();
    expect(await views.findBuyerDocument(store, BUYER, id, docId)).toMatchObject({ storage_path: "vault/u1", orders: { order_number: 1 } });
    expect(await views.listBuyerDocuments(store, "intruder", id)).toEqual([]);
    expect(keys((await views.listBuyerDocuments(store, BUYER, id))[0]!)).toEqual(["created_at", "id", "original_filename", "scan_status", "size_bytes"]);
  });
});

describe("checker views never reveal the buyer, the price or the file name", () => {
  it("shows the pool, books, then shows the job", async () => {
    const id = await placed();
    await release(id);
    // A file still waiting for its scan is not offered.
    await store.transaction(async (tx) => {
      const [d] = await tx.query({ collection: "documents", where: [["orderId", id]] });
      tx.update(d!.path, { scanStatus: "pending" });
    });
    expect(await views.listOpenJobs(deps, S1)).toEqual([]);
    await store.transaction(async (tx) => {
      const [d] = await tx.query({ collection: "documents", where: [["orderId", id]] });
      tx.update(d!.path, { scanStatus: "clean" });
    });
    const pool = await views.listOpenJobs(deps, S1);
    expect(pool).toHaveLength(1);
    expect(keys(pool[0]!)).toEqual(["buyer_deadline_at", "latest_upload_at", "order_id", "order_number", "rate_id", "rate_kes_cents", "required_reports", "requires_screenshot", "service_name"]);
    expect(pool[0]!.rate_kes_cents).toBe(8000);
    expect(pool[0]!.latest_upload_at).toBe(at(115).toISOString());

    await bookOrder(deps, { sellerId: S1, orderId: id, rateId: pool[0]!.rate_id, deliveryMinutes: 30 });
    expect(await views.getBookingStatus(deps, S1)).toEqual({ blocker: null, activeJobs: 1, deliveryMinutes: 30, missedToday: 0 });

    const jobs = await views.listOwnJobs(deps, S1);
    expect(jobs).toHaveLength(1);
    expect(keys(jobs[0]!)).toEqual([
      "assigned_at", "assignment_id", "buyer_deadline_at", "claim_status", "completed_at", "delivered_at", "evidence_note", "order_id",
      "order_number", "order_status", "rate_kes_cents", "release_reason", "released_at", "reports_submitted_at", "required_reports",
      "requires_screenshot", "review_ends_at", "service_name", "upload_due_at",
    ]);
    expect(jobs[0]).toMatchObject({ order_status: "assigned", evidence_note: "Check chapter 2", rate_kes_cents: 8000 });
    const text = JSON.stringify([pool, jobs, await views.listJobDocuments(deps, S1, id)]);
    expect(text).not.toMatch(/20000|1\.56|Secret Essay|kes_per_usdt|price_|buyer_id|buyerId/i);
    expect(await views.listJobDocuments(deps, S1, id)).toEqual([
      { document_id: expect.any(String), order_number: 1, mime_type: "m", size_bytes: 10, storage_path: "vault/u1" },
    ]);
    expect(await views.listJobDocuments(deps, "seller2", id)).toEqual([]);
  });

  it("shows a taken-back job without any detail of the order", async () => {
    const id = await placed();
    await release(id);
    await store.transaction(async (tx) => {
      const [d] = await tx.query({ collection: "documents", where: [["orderId", id]] });
      tx.update(d!.path, { scanStatus: "clean" });
    });
    await bookOrder(deps, { sellerId: S1, orderId: id, rateId: "r1", deliveryMinutes: 30 });
    clock = at(31);
    expect(await processOrderDeadline(deps, id)).toBe("reopened");
    const [job] = await views.listOwnJobs(deps, S1, id);
    expect(job).toMatchObject({ released_at: expect.any(String), release_reason: "missed_deadline", order_status: null, buyer_deadline_at: null, evidence_note: null });
    expect(await views.getBookingStatus(deps, S1)).toMatchObject({ activeJobs: 0, missedToday: 1 });
    expect(await views.listJobDocuments(deps, S1, id)).toEqual([]);
  });

  it("shows no pool while the checker cannot book", async () => {
    await store.transaction(async (tx) => tx.update(`sellers/${S1}`, { status: "suspended" }));
    expect(await views.listOpenJobs(deps, S1)).toEqual([]);
    expect((await views.getBookingStatus(deps, S1)).blocker).toBe("suspended");
  });
});

describe("deadline sweep", () => {
  it("processes everything due and reports counts, and is safe to repeat", async () => {
    const id = await placed();
    await release(id);
    clock = at(121);
    expect(await sweepDeadlines(deps)).toEqual({ due: 1, outcomes: { cancelled: 1 }, errors: 0 });
    expect(await sweepDeadlines(deps)).toEqual({ due: 0, outcomes: {}, errors: 0 });
  });
});
