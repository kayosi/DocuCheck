import { beforeEach, describe, expect, it } from "vitest";

import {
  bookOrder, buyerCancelOrder, dueDeadlines, listBookable, nairobiDay, placeOrder, processOrderDeadline,
  type Deps,
} from "@/features/orders-firebase/engine";
import { MemoryStore } from "@/lib/store/memory";

const T0 = new Date("2026-12-26T10:00:00Z");
let clock = T0;
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

let store: MemoryStore;
let deps: Deps;
const BUYER = "buyer1";
const S1 = "seller1";
const S2 = "seller2";

async function seed() {
  store = new MemoryStore();
  clock = T0;
  deps = { store, now: () => clock };
  await store.transaction(async (tx) => {
    tx.create("serviceTypes/ai", { isActive: true });
    tx.create("buyerPrices/p1", { serviceTypeId: "ai", priceKesCents: 20000, turnaroundMinutes: 120, retired: false });
    tx.create("settings/exchangeRate", { id: "r1", kesPerUsdt: "129.00" });
    tx.create("settings/marketplace", { bookingOpen: true });
    tx.create("paymentMethods/m1", { retired: false });
    for (const [id, name] of [[S1, "one"], [S2, "two"]] as const) {
      tx.create(`sellers/${id}`, { status: "active", deliveryMinutes: 30, name });
      tx.create(`sellerRates/rate-${id}`, { sellerId: id, serviceTypeId: "ai", status: "approved", rateKesCents: 8000 });
    }
  });
}

async function newUpload(id: string, overrides = {}) {
  await store.transaction(async (tx) =>
    tx.create(`uploads/${id}`, {
      buyerId: BUYER, status: "verified", scanStatus: "clean", expiresAt: at(60).toISOString(),
      storagePath: `u/${id}`, originalFilename: "essay.docx", mimeType: "application/x-test", sizeBytes: 10,
      sha256: "abc", scannedAt: T0.toISOString(), orderId: null, ...overrides,
    }),
  );
}

const place = (uploadId = "up1") =>
  placeOrder(deps, { buyerId: BUYER, uploadId, priceId: "p1", exchangeRateId: "r1", requiresScreenshot: false, evidenceNote: "" });

/** Makes an order payable and open to checkers, as a verified payment will in phase 14. */
async function release(orderId: string, received = 20000) {
  await store.transaction(async (tx) => {
    const o = (await tx.get(`orders/${orderId}`))!;
    tx.update(`orders/${orderId}`, {
      status: "available", accessBasis: "payment", historyCount: 2,
      charge: { ...(o.charge as object), receivedKesCents: received, settledAt: T0.toISOString() },
    });
  });
}
const order = async (id: string) => (await store.get(`orders/${id}`))!;

beforeEach(seed);

describe("placeOrder", () => {
  it("creates the order, a price snapshot, a document, history and an order number", async () => {
    await newUpload("up1");
    const id = await place();
    const o = await order(id);
    expect(o).toMatchObject({ orderNumber: 1, status: "awaiting_payment", buyerId: BUYER, accessBasis: null });
    expect(o.charge).toMatchObject({ priceKesCents: 20000, kesPerUsdt: "129.00", priceUsdt: "1.56" });
    expect(o.buyerDeadlineAt).toBe(at(120).toISOString());
    expect((await store.query({ collection: "documents", where: [["orderId", id]] })).length).toBe(1);
    expect(await store.query({ collection: `orders/${id}/history` })).toHaveLength(1);
    expect((await store.get("uploads/up1"))!.status).toBe("used");
  });

  it("returns the same order for a repeated submission", async () => {
    await newUpload("up1");
    const [a, b] = await Promise.all([place(), place()]);
    expect(a).toBe(b);
    expect((await store.query({ collection: "orders" })).length).toBe(1);
  });

  it("numbers orders in sequence, even when placed together", async () => {
    await newUpload("up1");
    await newUpload("up2");
    const [a, b] = await Promise.all([place("up1"), place("up2")]);
    const numbers = [(await order(a)).orderNumber, (await order(b)).orderNumber].sort();
    expect(numbers).toEqual([1, 2]);
  });

  it("refuses another buyer's upload, an expired one and an infected one", async () => {
    await newUpload("other", { buyerId: "someone-else" });
    await expect(place("other")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await newUpload("old", { expiresAt: at(-1).toISOString() });
    await expect(place("old")).rejects.toMatchObject({ code: "CONFLICT" });
    await newUpload("bad", { scanStatus: "infected" });
    await expect(place("bad")).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("refuses a changed price or exchange rate", async () => {
    await newUpload("up1");
    await store.transaction(async (tx) => tx.update("buyerPrices/p1", { retired: true }));
    await expect(place()).rejects.toThrow(/price has changed/);
    await store.transaction(async (tx) => tx.update("buyerPrices/p1", { retired: false }));
    await store.transaction(async (tx) => tx.update("settings/exchangeRate", { id: "r2" }));
    await expect(place()).rejects.toThrow(/exchange rate/);
  });

  it("blocks the eleventh unpaid order", async () => {
    for (let i = 0; i < 10; i++) {
      await newUpload(`u${i}`);
      await place(`u${i}`);
    }
    await newUpload("u10");
    await expect(place("u10")).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });

  it("is unavailable when nobody can be paid", async () => {
    await newUpload("up1");
    await store.transaction(async (tx) => tx.update("paymentMethods/m1", { retired: true }));
    await expect(place()).rejects.toThrow(/not available/);
  });
});

describe("booking", () => {
  async function openOrder(uploadId = "up1") {
    await newUpload(uploadId);
    const id = await place(uploadId);
    await release(id);
    return id;
  }

  it("books an open order and sets the upload time", async () => {
    const id = await openOrder();
    const due = await bookOrder(deps, { sellerId: S1, orderId: id, rateId: `rate-${S1}`, deliveryMinutes: 30 });
    expect(due).toBe(at(30).toISOString());
    expect(await order(id)).toMatchObject({ status: "assigned", assignedSellerId: S1 });
    const [assignment] = await store.query({ collection: "assignments", where: [["orderId", id]] });
    expect(assignment!.data).toMatchObject({ sellerId: S1, agreedRateKesCents: 8000, releasedAt: null });
  });

  it("never assigns one file to two checkers, even when both book at once", async () => {
    const id = await openOrder();
    const results = await Promise.allSettled([
      bookOrder(deps, { sellerId: S1, orderId: id, rateId: `rate-${S1}`, deliveryMinutes: 30 }),
      bookOrder(deps, { sellerId: S2, orderId: id, rateId: `rate-${S2}`, deliveryMinutes: 30 }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await store.query({ collection: "assignments", where: [["orderId", id]] })).toHaveLength(1);
  });

  it("allows two active jobs and refuses a third, even when booked at once", async () => {
    const ids = [await openOrder("a"), await openOrder("b"), await openOrder("c")];
    const results = await Promise.allSettled(
      ids.map((id) => bookOrder(deps, { sellerId: S1, orderId: id, rateId: `rate-${S1}`, deliveryMinutes: 30 })),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    const active = await store.query({ collection: "orders", where: [["assignedSellerId", S1], ["status", "assigned"]] });
    expect(active).toHaveLength(2);
  });

  it("does not show or allow orders that are unpaid, unscanned or the seller's own", async () => {
    await newUpload("up1");
    const unpaid = await place();
    await expect(bookOrder(deps, { sellerId: S1, orderId: unpaid, rateId: `rate-${S1}`, deliveryMinutes: 30 })).rejects.toThrow(/no longer available/);

    const unscanned = await openOrder("up2");
    await store.transaction(async (tx) => {
      const [d] = await tx.query({ collection: "documents", where: [["orderId", unscanned]] });
      tx.update(d!.path, { scanStatus: "pending" });
    });
    expect((await listBookable(deps, S1)).map((o) => o.orderId)).not.toContain(unscanned);

    const own = await openOrder("up3");
    await store.transaction(async (tx) => tx.update(`orders/${own}`, { buyerId: S1 }));
    expect((await listBookable(deps, S1)).map((o) => o.orderId)).not.toContain(own);
  });

  it("applies the seller blockers", async () => {
    const id = await openOrder();
    const book = (sellerId = S1) => bookOrder(deps, { sellerId, orderId: id, rateId: `rate-${sellerId}`, deliveryMinutes: 30 });
    await store.transaction(async (tx) => tx.update("settings/marketplace", { bookingOpen: false }));
    await expect(book()).rejects.toThrow(/paused/);
    await store.transaction(async (tx) => tx.update("settings/marketplace", { bookingOpen: true }));
    await store.transaction(async (tx) => tx.update(`sellers/${S1}`, { status: "suspended" }));
    await expect(book()).rejects.toThrow(/cannot book/);
    await store.transaction(async (tx) => tx.update(`sellers/${S1}`, { status: "active", deliveryMinutes: null }));
    await expect(book()).rejects.toThrow(/delivery time/);
    await store.transaction(async (tx) => tx.update(`sellers/${S1}`, { deliveryMinutes: 30 }));
    await store.transaction(async (tx) => tx.update(`sellerRates/rate-${S1}`, { status: "pending" }));
    await expect(book()).rejects.toThrow(/approved rate/);
  });

  it("refuses a delivery time that is too late for the deadline, and a stale rate", async () => {
    const id = await openOrder();
    await expect(bookOrder(deps, { sellerId: S1, orderId: id, rateId: `rate-${S1}`, deliveryMinutes: 118 })).rejects.toThrow(/too late/);
    await expect(bookOrder(deps, { sellerId: S1, orderId: id, rateId: "old-rate", deliveryMinutes: 30 })).rejects.toThrow(/rate/);
    await expect(bookOrder(deps, { sellerId: S1, orderId: id, rateId: `rate-${S1}`, deliveryMinutes: 2 })).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("tells the buyer and the checker, and never puts the other side's money in the message", async () => {
    const id = await openOrder();
    await bookOrder(deps, { sellerId: S1, orderId: id, rateId: `rate-${S1}`, deliveryMinutes: 30 });
    const notes = await store.query({ collection: "notifications" });
    const toBuyer = notes.find((n) => n.data.userId === BUYER)!.data;
    const toSeller = notes.find((n) => n.data.userId === S1)!.data;
    expect(`${toBuyer.title} ${toBuyer.body}`).not.toMatch(/80\.00|8,000/);
    expect(`${toSeller.title} ${toSeller.body}`).toMatch(/KES 80\.00/);
    expect(`${toSeller.title} ${toSeller.body}`).not.toMatch(/200\.00/);
  });
});

describe("deadlines", () => {
  async function booked(uploadId = "up1", minutes = 30) {
    await newUpload(uploadId);
    const id = await place(uploadId);
    await release(id);
    await bookOrder(deps, { sellerId: S1, orderId: id, rateId: `rate-${S1}`, deliveryMinutes: minutes });
    return id;
  }

  it("does nothing before a deadline", async () => {
    const id = await booked();
    clock = at(10);
    expect(await dueDeadlines(deps)).toEqual([]);
    expect(await processOrderDeadline(deps, id)).toBe("nothing");
  });

  it("reopens a missed upload for another checker while the buyer's deadline remains", async () => {
    const id = await booked();
    clock = at(31);
    expect(await dueDeadlines(deps)).toEqual([id]);
    expect(await processOrderDeadline(deps, id)).toBe("reopened");
    expect(await order(id)).toMatchObject({ status: "available", assignedSellerId: null, uploadDueAt: null });
    const [a] = await store.query({ collection: "assignments", where: [["orderId", id]] });
    expect(a!.data).toMatchObject({ releaseReason: "missed_deadline" });
    // The first checker cannot take it again; the second can.
    expect((await listBookable(deps, S1)).map((o) => o.orderId)).not.toContain(id);
    expect((await listBookable(deps, S2)).map((o) => o.orderId)).toContain(id);
    // Running the job twice changes nothing.
    expect(await processOrderDeadline(deps, id)).toBe("nothing");
  });

  it("cancels with full website credit when nobody delivers before the buyer's deadline", async () => {
    const id = await booked();
    clock = at(121);
    expect(await processOrderDeadline(deps, id)).toBe("missed_cancelled");
    expect(await order(id)).toMatchObject({ status: "cancelled" });
    expect((await store.get(`creditBalances/${BUYER}`))!.balanceKesCents).toBe(20000);
    expect(await processOrderDeadline(deps, id)).toBe("nothing");
    expect((await store.get(`creditBalances/${BUYER}`))!.balanceKesCents).toBe(20000);
  });

  it("cancels an order no checker booked, crediting what was paid", async () => {
    await newUpload("up1");
    const id = await place();
    await release(id);
    clock = at(121);
    expect(await processOrderDeadline(deps, id)).toBe("cancelled");
    expect((await store.get(`creditBalances/${BUYER}`))!.balanceKesCents).toBe(20000);
  });

  it("credits nothing for a pay-later order that was never paid", async () => {
    await newUpload("up1");
    const id = await place();
    await release(id, 0);
    await store.transaction(async (tx) => {
      const o = (await tx.get(`orders/${id}`))!;
      tx.update(`orders/${id}`, { accessBasis: "pay_later", charge: { ...(o.charge as object), settledAt: null, receivedKesCents: 0 } });
    });
    clock = at(121);
    expect(await processOrderDeadline(deps, id)).toBe("cancelled");
    expect(await store.get(`creditBalances/${BUYER}`)).toBeNull();
    expect((await order(id)).charge).toMatchObject({ voidedAt: clock.toISOString() });
  });

  it("holds the order open while a payment is waiting to be checked", async () => {
    await newUpload("up1");
    const id = await place();
    await release(id);
    await store.transaction(async (tx) => tx.create("payments/pay1", { orderId: id, status: "pending" }));
    clock = at(121);
    expect(await processOrderDeadline(deps, id)).toBe("nothing");
  });

  it("suspends a checker after three missed deadlines on one day", async () => {
    const outcomes: string[] = [];
    for (let i = 0; i < 3; i++) {
      const id = await booked(`u${i}`, 10);
      clock = at(11 + i * 20);
      outcomes.push(await processOrderDeadline(deps, id));
      // Book the next one later in the same day.
    }
    expect(outcomes).toEqual(["reopened", "reopened", "reopened+suspended"]);
    expect((await store.get(`sellers/${S1}`))!).toMatchObject({ status: "suspended" });
    const audit = await store.query({ collection: "auditLogs" });
    expect(audit.map((a) => a.data.action)).toContain("seller.suspended_automatically");
  });

  it("counts misses per Nairobi day, not per UTC day", () => {
    expect(nairobiDay("2026-12-26T20:59:00Z")).toBe("2026-12-26");
    expect(nairobiDay("2026-12-26T21:00:00Z")).toBe("2026-12-27");
  });
});

describe("buyer cancellation", () => {
  it("cancels an unpaid order and writes history", async () => {
    await newUpload("up1");
    const id = await place();
    expect(await buyerCancelOrder(deps, BUYER, id)).toEqual({ creditedKesCents: 0 });
    expect(await order(id)).toMatchObject({ status: "cancelled" });
    expect(await store.query({ collection: `orders/${id}/history` })).toHaveLength(2);
  });
  it("refuses another buyer, a paid order and an order with a live payment", async () => {
    await newUpload("up1");
    const id = await place();
    await expect(buyerCancelOrder(deps, "intruder", id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await store.transaction(async (tx) => tx.create("payments/p", { orderId: id, status: "pending" }));
    await expect(buyerCancelOrder(deps, BUYER, id)).rejects.toThrow(/payment has been recorded/);
    await release(id);
    await expect(buyerCancelOrder(deps, BUYER, id)).rejects.toThrow(/no longer be cancelled/);
  });
});
