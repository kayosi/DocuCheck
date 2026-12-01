import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  HANDOVER_MINUTES,
  MIN_DELIVERY_MINUTES,
  MISSED_DEADLINE_LIMIT,
} from "@/features/booking/rules";

import { createBookingKit, RATE_CENTS, type BookingKit } from "./booking-kit";
import { PRICE_CENTS } from "./payments-kit";

const denied = { code: "DC403" };
const conflict = { code: "DC409" };
const invalid = { code: "DC422" };

describe("work pool, booking and deadlines", () => {
  let kit: BookingKit;
  beforeAll(async () => {
    kit = await createBookingKit();
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  const documentsSeenBy = (seller: string, order: string) =>
    kit.run(seller, "select document_id from public.seller_job_documents($1)", [order]);

  it("uses the same limits as the application", async () => {
    expect(
      await kit.row(
        `select private.min_delivery_minutes() as min, private.handover_minutes() as handover,
           private.missed_deadline_limit() as missed`,
      ),
    ).toEqual({
      min: MIN_DELIVERY_MINUTES,
      handover: HANDOVER_MINUTES,
      missed: MISSED_DEADLINE_LIMIT,
    });
  });

  describe("pool", () => {
    it("lists a paid job with the checker's earnings and nothing about the buyer", async () => {
      const seller = await kit.checker();
      const { order } = await kit.openOrder();
      const job = (await kit.pool(seller)).find((row) => row.order_id === order)!;
      expect(Object.keys(job).sort()).toEqual(
        [
          "buyer_deadline_at",
          "latest_upload_at",
          "order_id",
          "order_number",
          "rate_id",
          "rate_kes_cents",
          "required_reports",
          "requires_screenshot",
          "service_name",
        ].sort(),
      );
      expect(Number(job.rate_kes_cents)).toBe(RATE_CENTS);
      expect(job.buyer_deadline_at.getTime() - job.latest_upload_at.getTime()).toBe(
        HANDOVER_MINUTES * 60_000,
      );
    });

    it("reveals no order, document or price before booking", async () => {
      const seller = await kit.checker();
      const { order } = await kit.openOrder();
      for (const sql of [
        "select * from public.orders where id = $1",
        "select * from public.documents where order_id = $1",
        "select * from public.order_charges where order_id = $1",
        "select * from public.payments where order_id = $1",
        "select * from public.payment_requests where order_id = $1",
        "select * from public.order_assignments where order_id = $1",
      ]) {
        expect(await kit.run(seller, sql, [order]), sql).toEqual([]);
      }
      expect(await kit.run(seller, "select * from public.buyer_prices")).toEqual([]);
      expect(await kit.run(seller, "select * from public.marketplace_settings")).toEqual([]);
    });

    it("leaves out unpaid orders", async () => {
      const seller = await kit.checker();
      const buyer = await kit.fx.buyer();
      const order = await kit.placeOrder(buyer);
      await kit.scan(order);
      expect(await kit.inPool(seller, order)).toBe(false);
      await expect(kit.book(seller, order)).rejects.toMatchObject(conflict);
    });

    it("leaves out files that have not passed the security scan", async () => {
      const seller = await kit.checker();
      const { order } = await kit.openOrder({ scanned: false });
      expect(await kit.inPool(seller, order)).toBe(false);
      await expect(kit.book(seller, order)).rejects.toMatchObject(conflict);
      await kit.scan(order, false);
      expect(await kit.inPool(seller, order)).toBe(false);
    });

    it("includes approved pay-later orders", async () => {
      const seller = await kit.checker();
      const { order } = await kit.payLaterOrder();
      expect(await kit.inPool(seller, order)).toBe(true);
      await kit.book(seller, order);
    });

    it("needs an approved rate for the check type", async () => {
      const seller = await kit.checker({ rate: null });
      const { order } = await kit.openOrder();
      expect(await kit.pool(seller)).toEqual([]);
      await expect(
        kit.book(seller, order, 60, randomUUID()),
      ).rejects.toMatchObject(conflict);
    });

    it("leaves out jobs with too little time left", async () => {
      const seller = await kit.checker();
      const { order } = await kit.openOrder();
      const shortest = (MIN_DELIVERY_MINUTES + HANDOVER_MINUTES) * 60;
      await kit.timeLeft(order, shortest - 5);
      expect(await kit.inPool(seller, order)).toBe(false);
      await expect(kit.book(seller, order, MIN_DELIVERY_MINUTES)).rejects.toMatchObject(conflict);
      await kit.timeLeft(order, shortest + 60);
      expect(await kit.inPool(seller, order)).toBe(true);
    });

    it.each([
      ["booking is paused", "booking_closed"],
      ["no delivery time is set", "no_delivery_time"],
      ["two jobs are active", "job_limit"],
    ])("is empty and refuses booking when %s", async (_, blocker) => {
      const seller = await kit.checker();
      const { order } = await kit.openOrder();
      if (blocker === "booking_closed") await kit.call(kit.admin, "admin_set_booking", false);
      if (blocker === "no_delivery_time") {
        await kit.db.pool.query(
          "update public.seller_profiles set delivery_minutes = null where user_id = $1",
          [seller],
        );
      }
      if (blocker === "job_limit") {
        await kit.book(seller, (await kit.openOrder()).order);
        await kit.book(seller, (await kit.openOrder()).order);
      }
      try {
        const [status] = await kit.run(seller, "select * from public.seller_booking_status()");
        expect(status!.blocker).toBe(blocker);
        expect(await kit.pool(seller)).toEqual([]);
        await expect(kit.book(seller, order)).rejects.toMatchObject(conflict);
      } finally {
        await kit.call(kit.admin, "admin_set_booking", true);
      }
    });

    it("is closed to suspended checkers, buyers and administrators", async () => {
      const seller = await kit.checker();
      const rate = await kit.rateOf(seller);
      const { order, buyer } = await kit.openOrder();
      await kit.call(kit.admin, "suspend_seller", seller, "Fixture suspension");
      for (const user of [seller, buyer, kit.admin]) {
        await expect(kit.pool(user)).rejects.toMatchObject(denied);
        await expect(kit.book(user, order, 60, rate)).rejects.toMatchObject(denied);
      }
      await expect(
        kit.db.asAnon((c) => c.query("select * from public.seller_open_jobs()")),
      ).rejects.toThrow(/permission denied/);
      expect((await kit.orderRow(order)).status).toBe("available");
    });
  });

  describe("booking", () => {
    it("records the assignment, due time, rate, history and both notices", async () => {
      const seller = await kit.checker();
      const { order, buyer } = await kit.openOrder();
      const before = await kit.orderRow(order);
      const due = (await kit.book(seller, order, 90)) as Date;

      const after = await kit.orderRow(order);
      expect(after).toMatchObject({ status: "assigned", seller });
      expect(after.upload_due_at).toEqual(due);
      expect(after.buyer_deadline_at).toEqual(before.buyer_deadline_at);
      const [assignment] = await kit.assignments(order);
      expect(assignment).toMatchObject({ seller, rate: RATE_CENTS, reason: null });
      expect(due.getTime() - assignment!.assigned_at.getTime()).toBe(90 * 60_000);
      expect(
        await kit.row(
          `select seller_id, changed_by from public.order_status_history
           where order_id = $1 and to_status = 'assigned'`,
          [order],
        ),
      ).toEqual({ seller_id: seller, changed_by: seller });

      const toSeller = (await kit.notifications(seller)).filter((n) => n.kind === "job.booked");
      expect(toSeller).toHaveLength(1);
      expect(toSeller[0]!.body).toContain("KES 175.00");
      expect(toSeller[0]!.body).not.toContain("300.00");
      const toBuyer = (await kit.notifications(buyer)).filter((n) => n.kind === "order.booked");
      expect(toBuyer).toHaveLength(1);
      expect(JSON.stringify(toBuyer)).not.toMatch(/175|KES/);
    });

    it("opens the document to the assigned checker only", async () => {
      const [seller, other] = [await kit.checker(), await kit.checker()];
      const { order } = await kit.openOrder();
      expect(await documentsSeenBy(seller, order)).toEqual([]);
      await kit.book(seller, order);
      expect(await documentsSeenBy(seller, order)).toHaveLength(1);
      expect(await documentsSeenBy(other, order)).toEqual([]);
    });

    it("closes the document the moment the upload time passes", async () => {
      const seller = await kit.checker();
      const { order } = await kit.openOrder();
      await kit.book(seller, order);
      await kit.overdue(order);
      expect(await documentsSeenBy(seller, order)).toEqual([]);
      await kit.process(order);
      expect(await documentsSeenBy(seller, order)).toEqual([]);
    });

    it("refuses a second checker and a repeated request", async () => {
      const [first, second] = [await kit.checker(), await kit.checker()];
      const { order } = await kit.openOrder();
      await kit.book(first, order);
      await expect(kit.book(second, order)).rejects.toMatchObject(conflict);
      await expect(kit.book(first, order)).rejects.toMatchObject(conflict);
      expect(await kit.assignments(order)).toHaveLength(1);
    });

    it("refuses a rate the checker did not confirm", async () => {
      const seller = await kit.checker();
      const { order } = await kit.openOrder();
      const shown = await kit.rateOf(seller);
      await kit.call(kit.admin, "set_seller_rate", seller, kit.fx.serviceTypeId, 100, null);
      await expect(kit.book(seller, order, 60, shown)).rejects.toThrow(/rate .* has changed/);
      expect((await kit.orderRow(order)).status).toBe("available");
    });

    it("refuses another checker's rate", async () => {
      const [seller, other] = [await kit.checker(), await kit.checker({ rate: 99900 })];
      const { order } = await kit.openOrder();
      await expect(
        kit.book(seller, order, 60, await kit.rateOf(other)),
      ).rejects.toMatchObject(conflict);
    });

    it("refuses delivery times that are missing, too short or too late", async () => {
      const seller = await kit.checker();
      const { order } = await kit.openOrder();
      await kit.timeLeft(order, 60 * 60);
      for (const minutes of [null, 0, MIN_DELIVERY_MINUTES - 1, 56, 61, 20000]) {
        await expect(
          kit.book(seller, order, minutes as number),
          String(minutes),
        ).rejects.toMatchObject(invalid);
      }
      await kit.book(seller, order, 54);
    });

    it("answers the same way for an unknown order", async () => {
      const seller = await kit.checker();
      await expect(kit.book(seller, randomUUID())).rejects.toThrow(
        "This job is no longer available to you",
      );
    });
  });

  describe("missed upload deadlines", () => {
    async function booked() {
      const seller = await kit.checker();
      const { order, buyer } = await kit.openOrder();
      await kit.book(seller, order);
      return { seller, order, buyer };
    }

    it("does nothing before the time", async () => {
      const { order } = await booked();
      expect(await kit.process(order)).toBe("nothing");
      expect(await kit.due()).not.toContain(order);
    });

    it("records the miss, reopens the order and keeps the buyer's deadline", async () => {
      const { seller, order, buyer } = await booked();
      await kit.overdue(order);
      const before = await kit.orderRow(order);
      expect(await kit.due()).toContain(order);

      expect(await kit.process(order)).toBe("reopened");
      expect(await kit.orderRow(order)).toMatchObject({
        status: "available",
        seller: null,
        upload_due_at: null,
        buyer_deadline_at: before.buyer_deadline_at,
      });
      const [assignment] = await kit.assignments(order);
      expect(assignment!.reason).toBe("missed_deadline");
      expect(assignment!.released_at).not.toBeNull();
      expect(
        await kit.row(
          `select reason, seller_id from public.order_status_history
           where order_id = $1 order by id desc limit 1`,
          [order],
        ),
      ).toEqual({ reason: "Upload deadline missed", seller_id: seller });
      expect((await kit.notifications(seller)).map((n) => n.kind)).toContain("job.released");
      expect((await kit.notifications(buyer)).map((n) => n.kind)).toContain("order.reopened");
      expect(await kit.sellerStatus(seller)).toBe("active");

      expect(await kit.process(order)).toBe("nothing");
      expect(await kit.assignments(order)).toHaveLength(1);
    });

    it("offers a reopened order to others, never to the checker who missed it", async () => {
      const { seller, order } = await booked();
      const other = await kit.checker();
      await kit.overdue(order);
      await kit.process(order);
      expect(await kit.inPool(seller, order)).toBe(false);
      await expect(kit.book(seller, order)).rejects.toMatchObject(conflict);
      expect(await kit.inPool(other, order)).toBe(true);
      await kit.book(other, order);
      expect(await kit.assignments(order)).toHaveLength(2);
    });

    async function miss(seller: string, due?: Date) {
      const { order } = await kit.openOrder();
      await kit.book(seller, order);
      await kit.overdue(order, due);
      return kit.process(order);
    }

    it("suspends on the third miss in a day and takes back the other job", async () => {
      const seller = await kit.checker();
      expect(await miss(seller)).toBe("reopened");
      expect(await miss(seller)).toBe("reopened");
      const other = await kit.openOrder();
      await kit.book(seller, other.order);
      expect(await kit.sellerStatus(seller)).toBe("active");

      expect(await miss(seller)).toBe("reopened+suspended");
      expect(await kit.sellerStatus(seller)).toBe("suspended");
      expect(await kit.orderRow(other.order)).toMatchObject({ status: "available", seller: null });
      expect((await kit.assignments(other.order))[0]!.reason).toBe("seller_suspended");
      expect(
        await kit.row(
          `select actor_id, metadata ->> 'missed' as missed from public.audit_logs
           where action = 'seller.suspended_automatically'
             and metadata ->> 'seller_id' = $1`,
          [seller],
        ),
      ).toEqual({ actor_id: null, missed: "3" });
      expect((await kit.notifications(seller)).map((n) => n.kind)).toContain("account.suspended");
      expect(
        (await kit.notifications(kit.admin)).some((n) => n.kind === "seller.suspended"),
      ).toBe(true);
      await expect(kit.pool(seller)).rejects.toMatchObject(denied);
    });

    it("counts Kenyan calendar days", async () => {
      const seller = await kit.checker();
      // 23:50 and 23:55 EAT on one day, then 00:05 EAT on the next.
      await miss(seller, new Date("2026-01-10T20:50:00Z"));
      await miss(seller, new Date("2026-01-10T20:55:00Z"));
      expect(await miss(seller, new Date("2026-01-10T21:05:00Z"))).toBe("reopened");
      expect(await kit.sellerStatus(seller)).toBe("active");
      expect(await miss(seller, new Date("2026-01-09T21:05:00Z"))).toBe("reopened+suspended");
    });

    it("suspends again for another miss that day after reinstatement", async () => {
      const seller = await kit.checker();
      for (let i = 0; i < 3; i += 1) await miss(seller);
      await kit.call(kit.admin, "reinstate_seller", seller, "Fixture reinstatement");
      expect(await miss(seller)).toBe("reopened+suspended");
    });

    it("cancels and credits when the buyer's deadline has passed too", async () => {
      const { seller, order, buyer } = await booked();
      await kit.pastDeadline(order);
      expect(await kit.process(order)).toBe("missed_cancelled");
      expect(await kit.orderRow(order)).toMatchObject({
        status: "cancelled",
        cancellation_reason: "No report was delivered before the deadline",
      });
      expect((await kit.assignments(order))[0]).toMatchObject({
        seller,
        reason: "missed_deadline",
      });
      expect(await kit.credit(buyer)).toBe(PRICE_CENTS);
      const notice = (await kit.notifications(buyer)).find((n) => n.kind === "order.cancelled")!;
      expect(notice.body).toContain("KES 300.00 was added");
      expect(
        (await kit.notifications(buyer)).some((n) => n.kind === "order.reopened"),
      ).toBe(false);
      expect(await kit.ledgerCheck()).toEqual([]);
    });

    it("counts that miss towards suspension", async () => {
      const seller = await kit.checker();
      await miss(seller);
      await miss(seller);
      const { order } = await kit.openOrder();
      await kit.book(seller, order);
      await kit.pastDeadline(order);
      expect(await kit.process(order)).toBe("missed_cancelled+suspended");
    });
  });

  describe("orders nobody delivered", () => {
    it("cancels a waiting order at the deadline with full credit, once", async () => {
      const { order, buyer } = await kit.openOrder();
      expect(await kit.process(order)).toBe("nothing");
      await kit.pastDeadline(order);
      expect(await kit.due()).toContain(order);
      expect(await kit.process(order)).toBe("cancelled");
      expect(await kit.process(order)).toBe("nothing");
      expect(await kit.credit(buyer)).toBe(PRICE_CENTS);
      expect(await kit.orderBooks(order)).toEqual({
        cash: PRICE_CENTS,
        buyer_credit: -PRICE_CENTS,
      });
    });

    it("removes the debt of an unpaid pay-later order", async () => {
      const { order, buyer } = await kit.payLaterOrder();
      await kit.pastDeadline(order);
      expect(await kit.process(order)).toBe("cancelled");
      expect(await kit.credit(buyer)).toBe(0);
      expect(await kit.orderState(order)).toMatchObject({ status: "cancelled", voided: true });
      const notice = (await kit.notifications(buyer)).find((n) => n.kind === "order.cancelled")!;
      expect(notice.body).toContain("Nothing is owed");
    });

    it("waits for a pending payment to be decided, so no money is lost", async () => {
      const { order, buyer } = await kit.payLaterOrder();
      const { paymentId } = await kit.submit(buyer, order);
      await kit.pastDeadline(order);
      expect(await kit.due()).not.toContain(order);
      expect(await kit.process(order)).toBe("nothing");

      await kit.call(kit.admin, "admin_reject_payment", paymentId, "Fixture rejection");
      expect(await kit.process(order)).toBe("cancelled");
    });

    it("reopens rather than cancels a late job while a payment is pending", async () => {
      const seller = await kit.checker();
      const { order, buyer } = await kit.payLaterOrder();
      await kit.book(seller, order);
      await kit.submit(buyer, order);
      await kit.pastDeadline(order);
      expect(await kit.process(order)).toBe("reopened");
      expect((await kit.orderRow(order)).status).toBe("available");
    });

    it("is processed by the application server only", async () => {
      const { order, buyer } = await kit.openOrder();
      for (const user of [buyer, kit.admin, await kit.checker()]) {
        for (const sql of [
          "select public.process_order_deadline($1)",
          "select public.record_job_run($1::text, 0)",
        ]) {
          await expect(kit.run(user, sql, [order])).rejects.toThrow(/permission denied/);
        }
        await expect(kit.run(user, "select public.due_deadlines(1)")).rejects.toThrow(
          /permission denied/,
        );
      }
      await kit.service("record_job_run", "deadlines", 2);
      expect(
        await kit.run(kit.admin, "select job, failures from public.job_heartbeats"),
      ).toEqual([{ job: "deadlines", failures: 2 }]);
      expect(await kit.run(buyer, "select * from public.job_heartbeats")).toEqual([]);
    });
  });

  describe("administrator", () => {
    it("releases a checker without counting a miss", async () => {
      const seller = await kit.checker();
      const { order } = await kit.openOrder();
      await kit.book(seller, order);
      await kit.call(kit.admin, "admin_release_order", order, "Fixture release");
      expect(await kit.orderRow(order)).toMatchObject({ status: "available", seller: null });
      expect((await kit.assignments(order))[0]!.reason).toBe("admin_action");
      expect(await kit.inPool(seller, order)).toBe(false);
      expect(
        await kit.row(
          `select actor_id, metadata ->> 'note' as note from public.audit_logs
           where action = 'order.released_by_admin' and entity_id = $1`,
          [order],
        ),
      ).toEqual({ actor_id: kit.admin, note: "Fixture release" });
    });

    it("cannot release a late job, an unbooked one, or without a reason", async () => {
      const seller = await kit.checker();
      const { order } = await kit.openOrder();
      const release = (note = "Fixture release") =>
        kit.call(kit.admin, "admin_release_order", order, note);
      await expect(release()).rejects.toMatchObject(conflict);
      await kit.book(seller, order);
      await expect(release("no")).rejects.toMatchObject(invalid);
      await expect(
        kit.call(seller, "admin_release_order", order, "Fixture release"),
      ).rejects.toMatchObject(denied);
      await kit.overdue(order);
      await expect(release()).rejects.toThrow(/missed deadline/);
    });

    it("takes jobs back on suspension, recording late ones as missed", async () => {
      const seller = await kit.checker();
      const [onTime, late] = [await kit.openOrder(), await kit.openOrder()];
      await kit.book(seller, onTime.order);
      await kit.book(seller, late.order);
      await kit.overdue(late.order);
      await kit.call(kit.admin, "suspend_seller", seller, "Fixture suspension");
      expect((await kit.assignments(onTime.order))[0]!.reason).toBe("seller_suspended");
      expect((await kit.assignments(late.order))[0]!.reason).toBe("missed_deadline");
      for (const { order } of [onTime, late]) {
        expect(await kit.orderRow(order)).toMatchObject({ status: "available", seller: null });
        expect(await documentsSeenBy(seller, order)).toEqual([]);
      }
      expect(
        await kit.row(
          `select metadata ->> 'active_jobs' as jobs from public.audit_logs
           where action = 'seller.suspended' and metadata ->> 'seller_id' = $1`,
          [seller],
        ),
      ).toEqual({ jobs: "2" });
    });

    it("tells the checker when their order is cancelled", async () => {
      const seller = await kit.checker();
      const { order } = await kit.openOrder();
      await kit.book(seller, order);
      await kit.call(kit.admin, "admin_cancel_order", order, "Fixture cancellation");
      expect((await kit.assignments(order))[0]!.reason).toBe("order_cancelled");
      const notice = (await kit.notifications(seller)).find((n) => n.kind === "job.released")!;
      expect(notice.title).toMatch(/was cancelled$/);
    });

    it("records a manual scan result once, with a reason", async () => {
      const { order } = await kit.openOrder({ scanned: false });
      const document = await kit.documentOf(order);
      const record = (user: string, clean: boolean, note = "Scanned with fixture tool") =>
        kit.call(user, "admin_record_document_scan", document, clean, note);
      await expect(record(await kit.checker(), true)).rejects.toMatchObject(denied);
      await expect(record(kit.admin, true, "ok")).rejects.toMatchObject(invalid);
      await record(kit.admin, false);
      await expect(record(kit.admin, true)).rejects.toMatchObject(conflict);
      expect(
        await kit.row(
          `select metadata ->> 'result' as result from public.audit_logs
           where action = 'document.scan_recorded' and entity_id = $1`,
          [document],
        ),
      ).toEqual({ result: "infected" });
    });

    it("opens and pauses booking, on the record", async () => {
      const seller = await kit.checker();
      await expect(kit.call(seller, "admin_set_booking", false)).rejects.toMatchObject(denied);
      await kit.call(kit.admin, "admin_set_booking", false);
      await kit.call(kit.admin, "admin_set_booking", false);
      await kit.call(kit.admin, "admin_set_booking", true);
      const { rows } = await kit.db.pool.query(
        `select action from public.audit_logs where entity_type = 'marketplace_settings'
         order by id desc limit 2`,
      );
      expect(rows.map((r) => r.action)).toEqual(["booking.opened", "booking.paused"]);
    });

    it("sees what needs attention", async () => {
      const seller = await kit.checker();
      const waiting = await kit.openOrder({ scanned: false });
      const working = await kit.openOrder();
      await kit.book(seller, working.order);
      const queue = await kit.run(kit.admin, "select * from public.admin_order_queue()");
      const find = (order: string) => queue.find((r) => r.order_id === order)!;
      expect(find(waiting.order)).toMatchObject({
        status: "available",
        document_scan: "pending",
        payment_pending: false,
        seller_id: null,
      });
      expect(find(waiting.order).free_checkers).toBeGreaterThan(0);
      expect(find(working.order)).toMatchObject({
        status: "assigned",
        document_scan: "clean",
        seller_id: seller,
        free_checkers: null,
      });
      await expect(
        kit.run(seller, "select * from public.admin_order_queue()"),
      ).rejects.toMatchObject(denied);
    });
  });

  describe("a checker's own jobs", () => {
    it("shows current details, and little once a job is taken back", async () => {
      const [seller, other] = [await kit.checker(), await kit.checker()];
      const { order } = await kit.openOrder();
      await kit.book(seller, order);
      const mine = (user: string) =>
        kit.run(user, "select * from public.seller_jobs($1)", [order]);
      const [current] = await mine(seller);
      expect(current).toMatchObject({ order_status: "assigned", release_reason: null });
      expect(current!.buyer_deadline_at).not.toBeNull();
      expect(await mine(other)).toEqual([]);

      await kit.overdue(order);
      await kit.process(order);
      await kit.book(other, order);
      const [past] = await mine(seller);
      expect(past).toMatchObject({
        release_reason: "missed_deadline",
        order_status: null,
        buyer_deadline_at: null,
        evidence_note: null,
      });
      await expect(mine(kit.admin)).rejects.toMatchObject(denied);
    });

    it("counts today's missed uploads", async () => {
      const seller = await kit.checker();
      const { order } = await kit.openOrder();
      await kit.book(seller, order);
      await kit.overdue(order);
      await kit.process(order);
      const [status] = await kit.run(seller, "select * from public.seller_booking_status()");
      expect(status).toMatchObject({ blocker: null, active_jobs: 0, missed_today: 1 });
    });
  });
});
