import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createBookingKit, type BookingKit } from "./booking-kit";
import { PRICE_CENTS } from "./payments-kit";

// Each case starts several transactions at once, on separate connections. They
// are repeated because a single round can pass by luck.
const ROUNDS = 8;

describe("concurrent booking", () => {
  let kit: BookingKit;
  beforeAll(async () => {
    kit = await createBookingKit();
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  const settle = async (attempts: Promise<unknown>[]) => {
    const results = await Promise.allSettled(attempts);
    return {
      succeeded: results.filter((r) => r.status === "fulfilled").length,
      codes: results.flatMap((r) =>
        r.status === "rejected" ? [(r.reason as { code?: string }).code] : [],
      ),
    };
  };

  const held = async (seller: string) =>
    (
      await kit.rows(
        "select 1 from public.orders where assigned_seller_id = $1 and status = 'assigned'",
        [seller],
      )
    ).length;

  /** No order has two open assignments, and each matches its order. */
  async function expectConsistent() {
    expect(
      await kit.rows(
        `select o.id from public.orders o
         left join public.order_assignments a on a.order_id = o.id and a.released_at is null
         group by o.id
         having count(a.id) <> case when o.status in ('assigned') then 1 else 0 end
            or (o.status = 'assigned'
                and bool_or(a.seller_id <> o.assigned_seller_id))`,
      ),
    ).toEqual([]);
  }

  it("gives one order to exactly one of many checkers", async () => {
    const sellers = await Promise.all(Array.from({ length: 5 }, () => kit.checker()));
    for (let round = 0; round < ROUNDS; round += 1) {
      const { order } = await kit.openOrder();
      const rates = await Promise.all(sellers.map((seller) => kit.rateOf(seller)));
      const { succeeded, codes } = await settle(
        sellers.map((seller, i) => kit.book(seller, order, 60, rates[i])),
      );
      expect(succeeded).toBe(1);
      expect(codes).toEqual(Array(sellers.length - 1).fill("DC409"));
      expect(await kit.assignments(order)).toHaveLength(1);
      await kit.call(kit.admin, "admin_cancel_order", order, "Fixture clean-up");
    }
    await expectConsistent();
  });

  it("never lets one checker pass two active jobs", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const seller = await kit.checker();
      const rate = await kit.rateOf(seller);
      const orders: string[] = [];
      for (let i = 0; i < 4; i += 1) orders.push((await kit.openOrder()).order);
      const { succeeded, codes } = await settle(
        orders.map((order) => kit.book(seller, order, 60, rate)),
      );
      expect(succeeded).toBe(2);
      expect(codes).toEqual(["DC409", "DC409"]);
      expect(await held(seller)).toBe(2);
    }
    await expectConsistent();
  });

  it("never leaves a suspended checker holding a job", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const seller = await kit.checker();
      const rate = await kit.rateOf(seller);
      const { order } = await kit.openOrder();
      const { codes } = await settle([
        kit.book(seller, order, 60, rate),
        kit.call(kit.admin, "suspend_seller", seller, "Fixture suspension"),
      ]);
      expect(codes.filter((code) => code !== "DC403")).toEqual([]);
      expect(await held(seller)).toBe(0);
      expect((await kit.orderRow(order)).status).toBe("available");
    }
    await expectConsistent();
  });

  it("settles a booking against a cancellation without leaving an assignment", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const seller = await kit.checker();
      const rate = await kit.rateOf(seller);
      const { order, buyer } = await kit.openOrder();
      const { codes } = await settle([
        kit.book(seller, order, 60, rate),
        kit.call(kit.admin, "admin_cancel_order", order, "Fixture cancellation"),
      ]);
      expect(codes.filter((code) => code !== "DC409")).toEqual([]);
      expect((await kit.orderRow(order)).status).toBe("cancelled");
      expect(await held(seller)).toBe(0);
      expect(await kit.credit(buyer)).toBe(PRICE_CENTS);
    }
    await expectConsistent();
  });

  it("processes a passed deadline once when the job runs several times", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const seller = await kit.checker();
      const { order, buyer } = await kit.openOrder();
      await kit.book(seller, order);
      await kit.pastDeadline(order);
      const results = await Promise.all([0, 1, 2, 3].map(() => kit.process(order)));
      expect(results.sort()).toEqual(["missed_cancelled", "nothing", "nothing", "nothing"]);
      expect(await kit.credit(buyer)).toBe(PRICE_CENTS);
      expect(await kit.assignments(order)).toHaveLength(1);
    }
    await expectConsistent();
  });

  it("does not deadlock when the job, a suspension and a booking meet", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const seller = await kit.checker();
      const rate = await kit.rateOf(seller);
      const jobs = [await kit.openOrder(), await kit.openOrder()];
      for (const { order } of jobs) await kit.book(seller, order);
      for (const { order } of jobs) await kit.overdue(order);
      const next = await kit.openOrder();
      const { codes } = await settle([
        ...jobs.map(({ order }) => kit.process(order)),
        kit.call(kit.admin, "suspend_seller", seller, "Fixture suspension"),
        kit.book(seller, next.order, 60, rate),
      ]);
      // 40P01 would be a deadlock.
      expect(codes.filter((code) => code !== "DC409" && code !== "DC403")).toEqual([]);
      expect(await held(seller)).toBe(0);
      for (const { order } of jobs) {
        expect((await kit.assignments(order)).map((a) => a.reason)).toEqual([
          "missed_deadline",
        ]);
      }
    }
    await expectConsistent();
  });

  it("suspends once when the third and fourth misses are processed together", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const seller = await kit.checker();
      for (let i = 0; i < 2; i += 1) {
        const { order } = await kit.openOrder();
        await kit.book(seller, order);
        await kit.overdue(order);
        await kit.process(order);
      }
      const jobs = [await kit.openOrder(), await kit.openOrder()];
      for (const { order } of jobs) await kit.book(seller, order);
      for (const { order } of jobs) await kit.overdue(order);
      const { codes } = await settle(jobs.map(({ order }) => kit.process(order)));
      expect(codes).toEqual([]);
      expect(await kit.sellerStatus(seller)).toBe("suspended");
      expect(
        await kit.rows(
          `select 1 from public.audit_logs where action = 'seller.suspended_automatically'
             and metadata ->> 'seller_id' = $1`,
          [seller],
        ),
      ).toHaveLength(1);
    }
    await expectConsistent();
  });
});
