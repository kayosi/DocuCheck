import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { RATE_CENTS } from "./booking-kit";
import { createDeliveryKit, type DeliveryKit } from "./delivery-kit";

const conflict = { code: "DC409" };
const denied = { code: "DC403" };

describe("pay later", () => {
  let kit: DeliveryKit;
  beforeAll(async () => {
    kit = await createDeliveryKit();
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  /** A buyer with one paid order, so they count as a repeat buyer. */
  async function repeatBuyer() {
    const { buyer } = await kit.openOrder();
    return buyer;
  }
  const approve = (buyer: string) => kit.call(kit.admin, "admin_set_pay_later", buyer, "approve", null);
  const state = async (buyer: string) =>
    (await kit.run(buyer, "select * from public.buyer_pay_later()"))[0]!;

  it("makes a first-time buyer pay first", async () => {
    const buyer = await kit.fx.buyer();
    const order = await kit.placeOrder(buyer);
    await expect(approve(buyer)).rejects.toMatchObject(conflict);
    await expect(kit.call(buyer, "use_pay_later", order)).rejects.toMatchObject(conflict);
    expect((await state(buyer)).status).toBe("none");
  });

  it("lets only an administrator decide, and only a buyer use it", async () => {
    const buyer = await repeatBuyer();
    await expect(kit.call(buyer, "admin_set_pay_later", buyer, "approve", null)).rejects.toMatchObject(denied);
    const seller = await kit.checker();
    await expect(kit.call(seller, "use_pay_later", await kit.placeOrder(buyer))).rejects.toBeTruthy();
  });

  it("releases an order for an approved repeat buyer and blocks the sixth unpaid order", async () => {
    const buyer = await repeatBuyer();
    await approve(buyer);
    const orders: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const order = await kit.placeOrder(buyer);
      expect(await kit.call(buyer, "use_pay_later", order)).toBe("released");
      orders.push(order);
    }
    const row = await kit.row("select status, access_basis from public.orders where id = $1", [orders[0]]);
    expect(row).toMatchObject({ status: "available", access_basis: "pay_later" });
    expect((await state(buyer)).unpaid).toBe(5);

    const sixth = await kit.placeOrder(buyer);
    await expect(kit.call(buyer, "use_pay_later", sixth)).rejects.toMatchObject(conflict);
    expect((await kit.row("select status from public.orders where id = $1", [sixth])).status).toBe(
      "awaiting_payment",
    );
    // The same order cannot be released twice.
    await expect(kit.call(buyer, "use_pay_later", orders[0])).rejects.toMatchObject(conflict);
  });

  it("runs the payment clock: due an hour after delivery, reminder, then suspension", async () => {
    const buyer = await repeatBuyer();
    await approve(buyer);
    const order = await kit.placeOrder(buyer);
    await kit.call(buyer, "use_pay_later", order);
    await kit.scan(order);
    expect(await kit.row("select payment_due_at from public.order_charges where order_id = $1", [order]))
      .toMatchObject({ payment_due_at: null });

    const seller = await kit.checker();
    await kit.book(seller, order);
    await kit.uploadAll(seller, order);
    await kit.submit(seller, order);
    const { minutes } = await kit.row(
      `select round(extract(epoch from (c.payment_due_at - o.delivered_at)) / 60)::int as minutes
       from public.order_charges c join public.orders o on o.id = c.order_id where c.order_id = $1`,
      [order],
    );
    expect(minutes).toBe(60);

    // Nothing to say yet.
    expect(await kit.service("process_payment_dues")).toMatchObject({ reminded: 0, overdue: 0 });

    await kit.rewrite(
      "update public.order_charges set payment_due_at = now() + interval '10 minutes' where order_id = $1",
      [order],
    );
    expect(await kit.service("process_payment_dues")).toMatchObject({ reminded: 1, suspended: 0 });
    expect(await kit.service("process_payment_dues")).toMatchObject({ reminded: 0 });
    expect(
      await kit.rows(
        "select 1 from public.notifications where user_id = $1 and channel = 'in_app' and kind = 'paylater.reminder'",
        [buyer],
      ),
    ).toHaveLength(1);
    expect(
      await kit.rows(
        "select 1 from public.notifications where user_id = $1 and channel = 'email' and kind = 'paylater.reminder'",
        [buyer],
      ),
    ).toHaveLength(1);

    await kit.rewrite(
      "update public.order_charges set payment_due_at = now() - interval '1 minute' where order_id = $1",
      [order],
    );
    expect(await kit.service("process_payment_dues")).toMatchObject({ overdue: 1, suspended: 1 });
    expect(await kit.service("process_payment_dues")).toMatchObject({ overdue: 0, suspended: 0 });
    expect((await state(buyer)).status).toBe("suspended");
    await expect(kit.call(buyer, "use_pay_later", await kit.placeOrder(buyer))).rejects.toMatchObject(conflict);
    await expect(approve(buyer)).rejects.toMatchObject(conflict);

    // The checker still earns the agreed amount although the buyer has not paid.
    await kit.windowPassed(order);
    expect(await kit.process(order)).toBe("completed");
    expect(await kit.earnings(order)).toEqual([
      { amount: RATE_CENTS, status: "payable", hold_reason: null },
    ]);
  });

  it("does not suspend a buyer whose payment is being checked", async () => {
    const buyer = await repeatBuyer();
    await approve(buyer);
    const order = await kit.placeOrder(buyer);
    await kit.call(buyer, "use_pay_later", order);
    await kit.scan(order);
    const seller = await kit.checker();
    await kit.book(seller, order);
    await kit.uploadAll(seller, order);
    await kit.submit(seller, order);
    const request = await kit.row(
      "select id from public.payment_requests where order_id = $1 and currency = 'KES'",
      [order],
    );
    await kit.call(buyer, "submit_payment", request.id, `PL${Date.now()}XYZ`, null);
    await kit.rewrite(
      "update public.order_charges set payment_due_at = now() - interval '1 minute' where order_id = $1",
      [order],
    );
    expect(await kit.service("process_payment_dues")).toMatchObject({ overdue: 0, suspended: 0 });
    expect((await state(buyer)).status).toBe("approved");
  });

  it("settles a delivered pay-later order when the buyer pays, and keeps pay later available", async () => {
    const buyer = await repeatBuyer();
    await approve(buyer);
    const order = await kit.placeOrder(buyer);
    await kit.call(buyer, "use_pay_later", order);
    await kit.scan(order);
    const seller = await kit.checker();
    await kit.book(seller, order);
    await kit.uploadAll(seller, order);
    await kit.submit(seller, order);

    const request = await kit.row(
      "select id from public.payment_requests where order_id = $1 and currency = 'USDT'",
      [order],
    );
    const txid = `PLPAID${Date.now()}`;
    await kit.call(buyer, "submit_payment", request.id, txid);
    await kit.providerRecord(txid);
    const payment = await kit.row("select id from public.payments where order_id = $1", [order]);
    expect(await kit.verify(payment.id)).toBeTruthy();
    expect(
      await kit.row(
        "select settled_at is not null as settled from public.order_charges where order_id = $1",
        [order],
      ),
    ).toEqual({ settled: true });
    expect((await state(buyer)).unpaid).toBe(0);
    expect(await kit.service("process_payment_dues")).toMatchObject({ overdue: 0, suspended: 0 });
  });

  it("lets the administrator revoke approval, with a reason", async () => {
    const buyer = await repeatBuyer();
    await approve(buyer);
    await expect(kit.call(kit.admin, "admin_set_pay_later", buyer, "revoke", "")).rejects.toMatchObject({
      code: "DC422",
    });
    await kit.call(kit.admin, "admin_set_pay_later", buyer, "revoke", "Too many late payments");
    expect((await state(buyer)).status).toBe("revoked");
    await expect(kit.call(buyer, "use_pay_later", await kit.placeOrder(buyer))).rejects.toMatchObject(conflict);
    await approve(buyer);
    expect((await state(buyer)).status).toBe("approved");
    const log = await kit.rows(
      "select action from public.audit_logs where entity_type = 'pay_later_accounts' and entity_id = $1",
      [buyer],
    );
    expect(log.length).toBeGreaterThanOrEqual(3);
  });

  it("removes a cancelled unpaid pay-later order from what the buyer owes", async () => {
    const buyer = await repeatBuyer();
    await approve(buyer);
    const order = await kit.placeOrder(buyer);
    await kit.call(buyer, "use_pay_later", order);
    expect((await state(buyer)).unpaid).toBe(1);
    await kit.call(kit.admin, "admin_cancel_order", order, "Buyer asked to cancel");
    expect((await state(buyer)).unpaid).toBe(0);
    expect(await kit.rows("select 1 from public.credit_ledger where order_id = $1", [order])).toEqual([]);
  });
});

describe("automation and the administrator's controls", () => {
  let kit: DeliveryKit;
  beforeAll(async () => {
    kit = await createDeliveryKit();
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  it("tells checkers about new files once, and who lost a race", async () => {
    const first = await kit.checker();
    const second = await kit.checker();
    const { order } = await kit.openOrder();
    expect(await kit.service("announce_available_orders")).toBeGreaterThanOrEqual(2);
    expect(await kit.service("announce_available_orders")).toBe(0);
    for (const seller of [first, second]) {
      const note = (await kit.notifications(seller)).find((n) => n.kind === "pool.new_file");
      expect(note).toBeTruthy();
      // A checker is never shown what the buyer pays.
      expect(note!.body).not.toMatch(/KES\s*300|30,?000/);
    }
    await kit.book(first, order);
    expect((await kit.notifications(second)).some((n) => n.kind === "pool.file_taken")).toBe(true);
    expect((await kit.notifications(first)).some((n) => n.kind === "pool.file_taken")).toBe(false);
  });

  it("warns a checker before the upload deadline, once", async () => {
    const { order, seller } = await kit.booked();
    expect(await kit.service("notify_deadlines_near")).toBe(0);
    await kit.rewrite(
      "update public.order_assignments set upload_due_at = now() + interval '20 minutes' where order_id = $1 and released_at is null",
      [order],
    );
    expect(await kit.service("notify_deadlines_near")).toBe(1);
    expect(await kit.service("notify_deadlines_near")).toBe(0);
    expect((await kit.notifications(seller)).some((n) => n.kind === "job.deadline_soon")).toBe(true);
  });

  it("sends a checker's notifications only to the Telegram chat they linked", async () => {
    const seller = await kit.checker();
    const other = await kit.checker();
    const code = (await kit.call(seller, "create_telegram_link_code")) as string;
    expect(code).toMatch(/^[A-F0-9]{10}$/);
    expect(await kit.service("link_telegram", "WRONGCODE1", "555")).toBe("invalid");
    expect(await kit.service("link_telegram", code, "555")).toBe("linked");
    expect(await kit.service("link_telegram", code, "555")).toBe("invalid");
    const second = (await kit.call(other, "create_telegram_link_code")) as string;
    expect(await kit.service("link_telegram", second, "555")).toBe("taken");

    const { order } = await kit.openOrder();
    await kit.book(seller, order);
    const taken = await kit.db.asService(
      async (c) => (await c.query("select * from public.claim_outbound(array['telegram'], 50)")).rows,
    );
    const mine = taken.filter((m: { title: string }) => m.title.includes("You booked"));
    expect(mine).toHaveLength(1);
    expect(mine[0].chat_id).toBe("555");

    await kit.call(seller, "unlink_telegram");
    await kit.call(seller, "create_telegram_link_code");
    expect(await kit.call(seller, "seller_telegram_linked")).toBe(false);
  });

  it("emails a buyer about delivery", async () => {
    const { buyer } = await kit.delivered();
    expect(
      await kit.rows(
        "select 1 from public.notifications where user_id = $1 and channel = 'email'",
        [buyer],
      ),
    ).not.toHaveLength(0);
  });

  it("records a job run, refuses overlap, and raises a fault after three failures", async () => {
    expect(await kit.service("claim_job", "unit_job", 60)).toBe(true);
    expect(await kit.service("claim_job", "unit_job", 60)).toBe(false);
    await kit.service("record_job_result", "unit_job", true, 12, { done: 1 }, null);
    expect(await kit.service("claim_job", "unit_job", 60)).toBe(true);
    for (let i = 0; i < 3; i += 1) {
      await kit.service("record_job_result", "unit_job", false, 5, {}, "It failed");
    }
    const faults = await kit.rows(
      "select 1 from public.claims where reference_key = 'fault:job:unit_job'",
    );
    expect(faults).toHaveLength(1);
    const health = await kit.call(kit.admin, "admin_system_health");
    expect(health.failed_runs.length).toBeGreaterThanOrEqual(3);
    expect(health.jobs.every((j: { stale: boolean }) => j.stale)).toBe(true);
  });

  it("sends the daily summary once", async () => {
    // The result depends on the hour in Nairobi; both outcomes are valid and repeatable.
    const first = await kit.service("send_daily_summary");
    expect(["waiting", "sent"]).toContain(first);
    if (first === "sent") {
      expect(await kit.service("send_daily_summary")).toBe("already");
      expect(
        await kit.rows(
          "select 1 from public.notifications where kind = 'admin.daily_summary' and channel = 'telegram'",
        ),
      ).toHaveLength(1);
    }
  });

  it("records a payout for exactly the payable amount, once per reference", async () => {
    const { order, seller } = await kit.delivered();
    await kit.windowPassed(order);
    await kit.process(order);
    const balances = await kit.run(kit.admin, "select * from public.admin_seller_balances()");
    const mine = balances.find((b: { seller_id: string }) => b.seller_id === seller);
    expect(Number(mine.payable_kes_cents)).toBe(RATE_CENTS);

    const pay = (amount: number, reference: string) =>
      kit.call(kit.admin, "admin_record_payout", seller, amount, "mpesa", reference, null, null);
    await expect(pay(RATE_CENTS + 1, "QWE123456")).rejects.toMatchObject(conflict);
    await expect(kit.call(seller, "admin_record_payout", seller, RATE_CENTS, "mpesa", "ABC12345", null, null))
      .rejects.toMatchObject(denied);
    await pay(RATE_CENTS, "QWE123456");
    expect(await kit.earnings(order)).toEqual([{ amount: RATE_CENTS, status: "paid", hold_reason: null }]);
    await expect(pay(RATE_CENTS, "QWE999999")).rejects.toMatchObject(conflict);
    expect((await kit.notifications(seller)).some((n) => n.kind === "seller.payout")).toBe(true);
    const ledger = await kit.run(kit.admin, "select check_name, passed from public.admin_ledger_check()");
    expect(ledger.filter((c) => !c.passed)).toEqual([]);
  });

  it("does not pay out an earning that is held for a claim", async () => {
    const { order, buyer, seller } = await kit.delivered();
    await kit.call(buyer, "open_claim", "privacy_leak", "My document appeared elsewhere online", order);
    await kit.windowPassed(order);
    await kit.process(order);
    const mine = (await kit.run(kit.admin, "select * from public.admin_seller_balances()")).find(
      (b: { seller_id: string }) => b.seller_id === seller,
    );
    expect(Number(mine.payable_kes_cents)).toBe(0);
    await expect(
      kit.call(kit.admin, "admin_record_payout", seller, RATE_CENTS, "mpesa", "HOLD12345", null, null),
    ).rejects.toMatchObject(conflict);
  });

  it("reports sales, margin and checker performance to administrators only", async () => {
    const report = await kit.run(kit.admin, "select * from public.admin_sales_report(7)");
    expect(report).toHaveLength(7);
    const total = report.reduce((sum: number, day: { margin_kes_cents: string }) => sum + Number(day.margin_kes_cents), 0);
    const sales = report.reduce((sum: number, day: { sales_kes_cents: string }) => sum + Number(day.sales_kes_cents), 0);
    const cost = report.reduce((sum: number, day: { seller_cost_kes_cents: string }) => sum + Number(day.seller_cost_kes_cents), 0);
    expect(total).toBe(sales - cost);
    expect(sales).toBeGreaterThan(0);
    expect(await kit.run(kit.admin, "select * from public.admin_seller_performance()")).not.toHaveLength(0);
    await expect(kit.run(await kit.checker(), "select * from public.admin_sales_report(7)")).rejects.toMatchObject(denied);
    const buyer = await kit.fx.buyer();
    await expect(kit.call(buyer, "admin_system_health")).rejects.toMatchObject(denied);
  });
});

describe("cancelling orders nobody paid for", () => {
  let kit: DeliveryKit;
  beforeAll(async () => {
    kit = await createDeliveryKit();
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  it("cancels an unpaid order after its deadline, owes nothing, and repeats safely", async () => {
    const buyer = await kit.fx.buyer();
    const order = await kit.placeOrder(buyer);
    expect(await kit.service("cancel_unpaid_orders")).toBe(0);
    await kit.rewrite(
      "update public.orders set created_at = now() - interval '3 hours', buyer_deadline_at = now() - interval '1 minute' where id = $1",
      [order],
    );
    expect(await kit.service("cancel_unpaid_orders")).toBe(1);
    expect(await kit.service("cancel_unpaid_orders")).toBe(0);
    expect((await kit.row("select status from public.orders where id = $1", [order])).status).toBe("cancelled");
    expect(await kit.rows("select 1 from public.credit_ledger where order_id = $1", [order])).toEqual([]);
  });

  it("leaves an order alone while its payment is being checked", async () => {
    const buyer = await kit.fx.buyer();
    const order = await kit.placeOrder(buyer);
    const request = await kit.row(
      "select id from public.payment_requests where order_id = $1 and currency = 'USDT'",
      [order],
    );
    await kit.call(buyer, "submit_payment", request.id, `UNPAID${Date.now()}X`);
    await kit.rewrite(
      "update public.orders set created_at = now() - interval '3 hours', buyer_deadline_at = now() - interval '1 minute' where id = $1",
      [order],
    );
    expect(await kit.service("cancel_unpaid_orders")).toBe(0);
  });
});
