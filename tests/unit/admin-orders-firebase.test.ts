import { beforeEach, describe, expect, it } from "vitest";

import * as ao from "@/features/orders-firebase/admin-orders";
import { bookOrder, placeOrder, type Deps } from "@/features/orders-firebase/engine";
import { MemoryStore } from "@/lib/store/memory";

const T0 = new Date("2026-12-26T10:00:00Z");
let clock = T0;
let store: MemoryStore;
let deps: Deps;
const minutes = (m: number) => { clock = new Date(clock.getTime() + m * 60_000); };

async function makeOrder(n: number) {
  await store.transaction(async (tx) =>
    tx.create(`uploads/up${n}`, { buyerId: "b1", status: "verified", scanStatus: "clean", expiresAt: new Date(T0.getTime() + 9e8).toISOString(), storagePath: `u/${n}`, originalFilename: "essay.docx", mimeType: "application/x-test", sizeBytes: 10, sha256: "abc", scannedAt: T0.toISOString(), orderId: null }),
  );
  const id = await placeOrder(deps, { buyerId: "b1", uploadId: `up${n}`, priceId: "p1", exchangeRateId: "r1", requiresScreenshot: false, evidenceNote: "" });
  await store.transaction(async (tx) => {
    const o = (await tx.get(`orders/${id}`))!;
    tx.update(`orders/${id}`, { status: "available", accessBasis: "payment", historyCount: 2, charge: { ...(o.charge as object), receivedKesCents: 20000, settledAt: T0.toISOString() } });
  });
  return id;
}

beforeEach(async () => {
  clock = T0; store = new MemoryStore(); deps = { store, now: () => clock };
  await store.transaction(async (tx) => {
    tx.create("users/b1", { role: "buyer", status: "active", fullName: "Amina Buyer" });
    tx.create("users/s1", { role: "seller", status: "active", fullName: "Sam Checker" });
    tx.create("users/a1", { role: "admin", status: "active", fullName: "Admin" });
    tx.create("serviceTypes/ai", { name: "AI check", isActive: true });
    tx.create("buyerPrices/p1", { serviceTypeId: "ai", priceKesCents: 20000, turnaroundMinutes: 120, retired: false });
    tx.create("settings/exchangeRate", { id: "r1", kesPerUsdt: "129.00" });
    tx.create("settings/marketplace", { bookingOpen: true });
    tx.create("paymentMethods/m1", { retired: false });
    tx.create("sellers/s1", { status: "active", deliveryMinutes: 30 });
    tx.create("sellers/s2", { status: "active", deliveryMinutes: 30 });
    tx.create("sellerRates/rate2", { sellerId: "s2", serviceTypeId: "ai", status: "approved", rateKesCents: 8000 });
    tx.create("sellerRates/rate1", { sellerId: "s1", serviceTypeId: "ai", status: "approved", rateKesCents: 8000 });
  });
});

describe("booking switch", () => {
  it("pauses and opens booking once, with an audit entry each time", async () => {
    await ao.setBooking(deps, { adminId: "a1", open: false });
    await ao.setBooking(deps, { adminId: "a1", open: false });
    expect((await ao.getBookingControls(store)).open).toBe(false);
    await ao.setBooking(deps, { adminId: "a1", open: true });
    expect((await ao.getBookingControls(store)).open).toBe(true);
    expect((await store.query({ collection: "auditLogs" })).map((a) => a.data.action).sort()).toEqual(["booking.opened", "booking.paused"]);
  });
  it("stops checkers booking while paused", async () => {
    const id = await makeOrder(1);
    await ao.setBooking(deps, { adminId: "a1", open: false });
    await expect(bookOrder(deps, { sellerId: "s1", orderId: id, rateId: "rate1", deliveryMinutes: 30 })).rejects.toThrow();
  });
});

describe("releasing an order", () => {
  it("takes the order back, keeps the history, and tells both sides", async () => {
    const id = await makeOrder(1);
    await bookOrder(deps, { sellerId: "s1", orderId: id, rateId: "rate1", deliveryMinutes: 30 });
    await expect(ao.adminReleaseOrder(deps, { adminId: "a1", orderId: id, note: " " })).rejects.toMatchObject({ code: "VALIDATION" });
    await ao.adminReleaseOrder(deps, { adminId: "a1", orderId: id, note: "Checker asked to leave" });
    expect(await store.get(`orders/${id}`)).toMatchObject({ status: "available", assignedSellerId: null });
    const rows = await ao.listOrderAssignments(store, id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ release_reason: "admin_action", seller: { full_name: "Sam Checker" } });
    expect((await store.query({ collection: "notifications", where: [["kind", "job.released"]] })).length).toBe(1);
    expect((await store.query({ collection: "notifications", where: [["kind", "order.reopened"]] })).length).toBe(1);
    expect((await store.query({ collection: "auditLogs", where: [["action", "order.released_by_admin"]] })).length).toBe(1);
    expect(await ao.countMissedDeadlines(store, "s1")).toBe(0);
    await expect(ao.adminReleaseOrder(deps, { adminId: "a1", orderId: id, note: "again" })).rejects.toMatchObject({ code: "CONFLICT" });
    // Another checker can now book it; the first cannot take it again.
    await bookOrder(deps, { sellerId: "s2", orderId: id, rateId: "rate2", deliveryMinutes: 30 });
  });
  it("refuses once the upload time has passed, leaving it to the deadline job", async () => {
    const id = await makeOrder(1);
    await bookOrder(deps, { sellerId: "s1", orderId: id, rateId: "rate1", deliveryMinutes: 30 });
    minutes(31);
    await expect(ao.adminReleaseOrder(deps, { adminId: "a1", orderId: id, note: "late" })).rejects.toThrow(/missed deadline/);
    await expect(ao.adminReleaseOrder(deps, { adminId: "a1", orderId: "missing", note: "x" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("lists", () => {
  it("lists all orders newest first with names, and counts by status", async () => {
    const a = await makeOrder(1);
    minutes(1);
    const b = await makeOrder(2);
    await bookOrder(deps, { sellerId: "s1", orderId: a, rateId: "rate1", deliveryMinutes: 30 });
    const rows = await ao.listAllOrders(store, 10);
    expect(rows.map((r) => r.order_number)).toEqual([2, 1]);
    expect(rows[1]).toMatchObject({ buyer: { full_name: "Amina Buyer" }, seller: { full_name: "Sam Checker" }, service_types: { name: "AI check" }, order_charges: { price_kes_cents: 20000 } });
    expect(rows[0]!.seller).toBeNull();
    expect(await ao.listAllOrders(store, 1)).toHaveLength(1);
    expect(await ao.countOrdersWithStatus(store, "available")).toBe(1);
    expect((await ao.listSellerAssignments(store, "s1"))[0]).toMatchObject({ order_id: a, orders: { order_number: 1, status: "assigned" } });
    void b;
  });
  it("lists an order's documents, and finds one only under its own order", async () => {
    const a = await makeOrder(1);
    const b = await makeOrder(2);
    const [doc] = await store.query({ collection: "documents", where: [["orderId", a]] });
    const docs = await ao.listOrderDocuments(store, a);
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ original_filename: "essay.docx", size_bytes: 10 });
    const documentId = doc!.path.split("/")[1]!;
    expect(await ao.findOrderDocument(store, a, documentId)).toMatchObject({ storage_path: "u/1", orders: { order_number: 1 } });
    expect(await ao.findOrderDocument(store, b, documentId)).toBeNull();
  });
});
