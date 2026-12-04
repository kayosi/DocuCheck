import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PRICE_CENTS } from "./payments-kit";
import { RATE_CENTS } from "./booking-kit";
import { createDeliveryKit, type DeliveryKit } from "./delivery-kit";

// The final audit's checks, each stated as a test of the behaviour the project
// instructions require. Detail lives in the other suites; these read as the
// critical paths a reviewer would walk through.

describe("final audit", () => {
  let kit: DeliveryKit;
  beforeAll(async () => {
    kit = await createDeliveryKit();
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  const ledger = async () =>
    Object.fromEntries(
      (
        await kit.rows("select account, balance_kes_cents::bigint as v from public.ledger_balances")
      ).map((r) => [r.account, Number(r.v)]),
    );

  describe("1. a screenshot cannot unlock a document", () => {
    it("leaves an order locked and invisible to checkers whatever is uploaded", async () => {
      const buyer = await kit.fx.buyer();
      const order = await kit.placeOrder(buyer);
      await kit.scan(order).catch(() => undefined);
      const before = await kit.row("select status, access_basis from public.orders where id = $1", [order]);
      expect(before).toEqual({ status: "awaiting_payment", access_basis: null });
      const seller = await kit.checker();
      const pool = await kit.run(seller, "select order_id from public.seller_open_jobs()");
      expect(pool.map((p: { order_id: string }) => p.order_id)).not.toContain(order);
      await expect(kit.book(seller, order)).rejects.toBeTruthy();
    });
  });

  describe("2. a reused transaction ID cannot unlock another order", () => {
    it("rejects the second order and leaves it locked", async () => {
      const first = await kit.openOrder();
      const used = await kit.row(
        "select provider_transaction_id as t from public.payments where order_id = $1",
        [first.order],
      );
      const buyer = await kit.fx.buyer();
      const order = await kit.placeOrder(buyer);
      const request = await kit.row(
        "select id from public.payment_requests where order_id = $1 and currency = 'USDT'",
        [order],
      );
      const attempt = await kit.call(buyer, "submit_payment", request.id, used.t.toLowerCase());
      expect(JSON.stringify(attempt)).toMatch(/duplicate/);
      expect(
        (await kit.row("select status from public.orders where id = $1", [order])).status,
      ).toBe("awaiting_payment");
    });
  });

  describe("3. two checkers cannot book the same file", () => {
    it("lets exactly one of many simultaneous bookings win", async () => {
      const { order } = await kit.openOrder();
      const sellers = await Promise.all(Array.from({ length: 6 }, () => kit.checker()));
      const results = await Promise.allSettled(sellers.map((s) => kit.book(s, order)));
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(
        await kit.rows(
          "select 1 from public.order_assignments where order_id = $1 and released_at is null",
          [order],
        ),
      ).toHaveLength(1);
    });
  });

  describe("4, 5 and 8. an order progresses alone, only whole sets are delivered, money is exact", () => {
    it("runs from payment to completion with no administrator action", async () => {
      const before = await ledger();
      const job = await kit.booked();
      // A set with a file missing is refused, and nothing is delivered.
      await kit.upload(job.seller, job.order, "ai_report");
      await expect(kit.submit(job.seller, job.order)).rejects.toMatchObject({ code: "DC422" });
      expect((await kit.row("select status from public.orders where id = $1", [job.order])).status).toBe(
        "assigned",
      );

      await kit.uploadAll(job.seller, job.order);
      expect(await kit.submit(job.seller, job.order)).toBe("delivered");
      await kit.windowPassed(job.order);
      // The scheduled job, not a person, completes it.
      expect(await kit.process(job.order)).toBe("completed");
      expect(await kit.earnings(job.order)).toEqual([
        { amount: RATE_CENTS, status: "payable", hold_reason: null },
      ]);

      // Sales, checker cost and margin come out exactly.
      const after = await ledger();
      expect((after.sales ?? 0) - (before.sales ?? 0)).toBe(-PRICE_CENTS);
      expect((after.seller_cost ?? 0) - (before.seller_cost ?? 0)).toBe(RATE_CENTS);
      const report = await kit.run(kit.admin, "select * from public.admin_sales_report(1)");
      const today = report[0]!;
      expect(Number(today.margin_kes_cents)).toBe(Number(today.sales_kes_cents) - Number(today.seller_cost_kes_cents));
      expect(Number(today.sales_kes_cents)).toBeGreaterThanOrEqual(PRICE_CENTS);
      const checks = await kit.run(kit.admin, "select check_name, passed from public.admin_ledger_check()");
      expect(checks.filter((c) => !c.passed)).toEqual([]);
    });

    it("records the checker's performance", async () => {
      const { order, seller } = await kit.delivered();
      await kit.windowPassed(order);
      await kit.process(order);
      const perf = (await kit.run(kit.admin, "select * from public.admin_seller_performance()")).find(
        (p: { seller_id: string }) => p.seller_id === seller,
      );
      expect(perf).toMatchObject({ completed_jobs: 1, on_time_percent: 100, missed_deadlines: 0 });
      expect(perf.avg_delivery_minutes).not.toBeNull();
    });
  });

  describe("6. a sixth unpaid file is blocked, even when asked at once", () => {
    it("lets only five of seven simultaneous requests through", async () => {
      const { buyer } = await kit.openOrder();
      await kit.call(kit.admin, "admin_set_pay_later", buyer, "approve", null);
      const orders = await Promise.all(Array.from({ length: 7 }, () => kit.placeOrder(buyer)));
      const results = await Promise.allSettled(orders.map((o) => kit.call(buyer, "use_pay_later", o)));
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(5);
      expect(
        (await kit.row("select count(*)::int as n from public.orders where buyer_id = $1 and access_basis = 'pay_later'", [buyer])).n,
      ).toBe(5);
    });
  });

  describe("7. nobody reaches another person's files, chats, reports or prices", () => {
    it("refuses every administrator function to buyers, checkers and strangers", async () => {
      const functions = await kit.rows(
        `select p.proname, p.proargtypes::oid[] as arg_oids,
                (select coalesce(string_agg(format_type(t, null), ', ' order by o), '')
                 from unnest(p.proargtypes::oid[]) with ordinality as a(t, o)) as arg_types
         from pg_proc p
         where p.pronamespace = 'public'::regnamespace and p.proname like 'admin\\_%'
           and has_function_privilege('authenticated', p.oid, 'execute')`,
      );
      expect(functions.length).toBeGreaterThan(30);
      const buyer = await kit.fx.buyer();
      const seller = await kit.checker();
      const stranger = randomUUID();
      const leaks: string[] = [];
      for (const fn of functions) {
        const args = fn.arg_types
          ? fn.arg_types.split(", ").map((t: string) => `null::${t}`).join(", ")
          : "";
        for (const who of [buyer, seller, stranger]) {
          const code = await kit
            .run(who, `select * from public.${fn.proname}(${args})`)
            .then(() => "allowed", (error: { code?: string }) => error.code);
          if (code !== "DC403") leaks.push(`${fn.proname}: ${code}`);
        }
      }
      // Authorisation comes before any other check, so nothing is learned by probing.
      expect([...new Set(leaks)]).toEqual([]);
    });

    it("keeps each buyer's orders, chats and prices from other buyers and from checkers", async () => {
      const job = await kit.delivered();
      const other = await kit.fx.buyer();
      expect(await kit.run(other, "select 1 from public.orders where id = $1", [job.order])).toEqual([]);
      expect(await kit.run(other, "select 1 from public.reports where order_id = $1", [job.order])).toEqual([]);
      expect(await kit.run(other, "select * from public.buyer_order_reports($1)", [job.order])).toEqual([]);
      await expect(kit.run(other, "select * from public.chat_messages_for($1)", [job.order])).resolves.toEqual([]);
      const otherSeller = await kit.checker();
      expect(await kit.run(otherSeller, "select * from public.seller_report_files($1)", [job.order])).toEqual([]);
      // Checkers never read what buyers pay, nor buyers what checkers earn.
      await expect(kit.run(job.seller, "select price_kes_cents from public.order_charges")).resolves.toEqual([]);
      await expect(kit.run(job.buyer, "select amount_kes_cents from public.seller_earnings")).resolves.toEqual([]);
      await expect(kit.run(job.buyer, "select * from public.seller_rates")).resolves.toEqual([]);
    });

    it("keeps scheduler tables, link codes and other people's accounts closed", async () => {
      const buyer = await kit.fx.buyer();
      const seller = await kit.checker();
      expect(await kit.run(seller, "select 1 from public.job_runs")).toEqual([]);
      await expect(kit.run(seller, "select 1 from public.telegram_link_codes")).rejects.toBeTruthy();
      const { buyer: other } = await kit.openOrder();
      await kit.call(kit.admin, "admin_set_pay_later", other, "approve", null);
      expect(await kit.run(buyer, "select 1 from public.pay_later_accounts where buyer_id = $1", [other])).toEqual([]);
      expect(await kit.run(seller, "select 1 from public.pay_later_accounts")).toEqual([]);
      expect(await kit.run(buyer, "select 1 from public.notifications where user_id = $1", [other])).toEqual([]);
    });
  });

  describe("9. critical failures alert the administrator", () => {
    it("queues Telegram and email to the administrator and opens a case, once", async () => {
      const key = `audit-${randomUUID().slice(0, 8)}`;
      await kit.service("record_system_fault", key, "The audit fault: payments cannot be checked.");
      await kit.service("record_system_fault", key, "The audit fault: payments cannot be checked.");
      expect(
        await kit.rows("select 1 from public.claims where reference_key = $1", [`fault:${key}`]),
      ).toHaveLength(1);
      const queued = await kit.rows(
        `select channel from public.notifications
         where user_id = $1 and channel in ('telegram', 'email') and body like '%audit fault%'`,
        [kit.admin],
      );
      expect(queued.map((q) => q.channel).sort()).toEqual(["email", "telegram"]);
    });
  });

  const purgeList = (days: number, limit: number) =>
    kit.db.asService(
      async (c) =>
        (await c.query("select * from public.files_due_for_purge($1, $2)", [days, limit])).rows as Array<{
          kind: string;
          file_id: string;
        }>,
    );

  describe("file retention", () => {
    it("removes only the files of old finished orders without an open claim", async () => {
      const done = await kit.delivered();
      await kit.windowPassed(done.order);
      await kit.process(done.order);
      const early = await purgeList(90, 100);
      expect(early.filter((d) => d.kind === "report")).toEqual([]);
      await kit.rewrite("update public.orders set completed_at = now() - interval '91 days' where id = $1", [done.order]);
      const due = await purgeList(90, 100);
      const reports = due.filter((d) => d.kind === "report");
      expect(reports.length).toBeGreaterThan(0);
      expect(due.some((d) => d.kind === "document")).toBe(true);

      for (const file of due) await kit.service("record_file_purged", file.kind, file.file_id);
      expect(await kit.run(done.buyer, "select * from public.buyer_order_reports($1)", [done.order])).toEqual([]);
      const audit = await kit.rows("select 1 from public.audit_logs where action = 'file.purged'");
      expect(audit.length).toBeGreaterThanOrEqual(due.length);
      // The order, its earning and the books are untouched.
      expect((await kit.row("select status from public.orders where id = $1", [done.order])).status).toBe("completed");
      expect(await kit.earnings(done.order)).toHaveLength(1);
    });

    it("keeps the files of an order with an open claim", async () => {
      const job = await kit.delivered();
      await kit.call(job.buyer, "open_claim", "privacy_leak", "My document appeared elsewhere online", job.order);
      await kit.rewrite("update public.orders set completed_at = now() - interval '200 days', status = 'completed' where id = $1", [job.order]);
      const due = await purgeList(90, 500);
      const mine = await kit.rows("select id from public.reports where order_id = $1", [job.order]);
      for (const r of mine) expect(due.map((d) => d.file_id)).not.toContain(r.id);
    });
  });
});
