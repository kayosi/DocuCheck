import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createFixtures,
  createTestDatabase,
  type Fixtures,
  type TestDatabase,
} from "./harness";

describe("business rules enforced by the database", () => {
  let db: TestDatabase;
  let fx: Fixtures;
  let buyer: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    fx = await createFixtures(db);
    buyer = await fx.buyer();
  });
  afterAll(async () => {
    await db?.drop();
  });

  const service = (sql: string, values: unknown[] = []) =>
    db.asService((c) => c.query(sql, values));
  const statusOf = async (orderId: string) =>
    (await db.pool.query("select status from public.orders where id = $1", [orderId])).rows[0]
      .status;

  describe("access to a document", () => {
    it("cannot be granted without a verified payment", async () => {
      const orderId = await fx.order(buyer);
      await expect(fx.release(orderId)).rejects.toThrow(/No verified payment/);
      await fx.payment(orderId, buyer, { status: "pending" });
      await expect(fx.release(orderId)).rejects.toThrow(/No verified payment/);
      await expect(
        service("update public.orders set status = 'available' where id = $1", [orderId]),
      ).rejects.toThrow(/orders_access_required/);
    });

    it("cannot be granted by claiming credit that was not spent", async () => {
      const orderId = await fx.order(buyer);
      await expect(fx.release(orderId, "website_credit")).rejects.toThrow(/does not cover/);
    });

    it("requires new orders to start unpaid", async () => {
      await expect(
        service(
          `insert into public.orders
             (buyer_id, service_type_id, buyer_deadline_at, status, access_basis, access_granted_at)
           values ($1, $2, now() + interval '1 hour', 'available', 'pay_later', now())`,
          [buyer, fx.serviceTypeId],
        ),
      ).rejects.toThrow(/start unpaid/);
    });
  });

  describe("payments", () => {
    it("cannot be verified when the amount differs", async () => {
      const orderId = await fx.order(buyer);
      await expect(fx.payment(orderId, buyer, { received: "299.99" })).rejects.toThrow(
        /payments_verified_matches_record/,
      );
    });

    it("cannot reuse a live transaction id, in any letter case", async () => {
      const first = await fx.order(buyer);
      const second = await fx.order(buyer);
      await fx.payment(first, buyer, { txid: "ABC12345" });
      await expect(
        fx.payment(second, buyer, { txid: "abc12345", status: "pending" }),
      ).rejects.toThrow(/payments_transaction_id_unused/);
    });

    it("allows a rejected transaction id to be submitted again", async () => {
      const first = await fx.order(buyer);
      const second = await fx.order(buyer);
      await fx.payment(first, buyer, { txid: "RETRY-1", status: "rejected" });
      await expect(fx.payment(second, buyer, { txid: "RETRY-1" })).resolves.toBeUndefined();
    });

    it.each(["PAD12345 ", "PAD12345\n", "PAD\u200b12345", "abc"])(
      "rejects the disguised or malformed transaction id %j",
      async (txid) => {
        const orderId = await fx.order(buyer);
        await expect(fx.payment(orderId, buyer, { txid })).rejects.toThrow(
          /transaction_id_check/,
        );
      },
    );

    it("are final once verified", async () => {
      const orderId = await fx.paidOrder(buyer);
      await expect(
        service("update public.payments set status = 'rejected' where order_id = $1", [orderId]),
      ).rejects.toThrow(/final/);
    });
  });

  describe("booking", () => {
    it("never assigns one order to two checkers, even simultaneously", async () => {
      const orderId = await fx.paidOrder(buyer);
      const sellers = [await fx.seller("race-1"), await fx.seller("race-2")];
      const results = await Promise.allSettled(
        sellers.map((sellerId) => fx.book(orderId, sellerId)),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const { rows } = await db.pool.query(
        "select count(*)::int as n from public.order_assignments where order_id = $1",
        [orderId],
      );
      expect(rows[0].n).toBe(1);
    });

    it("limits a checker to two active jobs, even simultaneously", async () => {
      const sellerId = await fx.seller("busy");
      const orders = [
        await fx.paidOrder(buyer),
        await fx.paidOrder(buyer),
        await fx.paidOrder(buyer),
        await fx.paidOrder(buyer),
      ];
      const results = await Promise.allSettled(orders.map((id) => fx.book(id, sellerId)));
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
      for (const result of results) {
        if (result.status === "rejected") {
          expect(String(result.reason)).toMatch(/two active jobs/);
        }
      }
    });

    it("rejects accounts that are not active checkers", async () => {
      const orderId = await fx.paidOrder(buyer);
      const otherBuyer = await fx.buyer("not-a-seller");
      await expect(fx.book(orderId, otherBuyer)).rejects.toThrow(/not approved and active/);
    });

    it("allows a released order to be booked by someone else, keeping history", async () => {
      const orderId = await fx.paidOrder(buyer);
      const first = await fx.seller("late");
      const second = await fx.seller("replacement");
      await fx.book(orderId, first);
      await db.asService(async (c) => {
        await c.query("select set_config('app.status_reason', 'missed deadline', true)");
        await c.query(
          `update public.orders set status = 'available', assigned_seller_id = null,
             upload_due_at = null where id = $1`,
          [orderId],
        );
        await c.query(
          `update public.order_assignments
           set released_at = now(), release_reason = 'missed_deadline'
           where order_id = $1 and released_at is null`,
          [orderId],
        );
      });
      await fx.book(orderId, second);

      const { rows } = await db.pool.query(
        `select to_status, seller_id, reason from public.order_status_history
         where order_id = $1 order by id`,
        [orderId],
      );
      expect(rows.map((r) => r.to_status)).toEqual([
        "awaiting_payment",
        "available",
        "assigned",
        "available",
        "assigned",
      ]);
      expect(rows[3]).toMatchObject({ seller_id: first, reason: "missed deadline" });
      await expect(
        db.pool.query("delete from public.order_status_history"),
      ).rejects.toThrow(/not permitted/);
    });
  });

  describe("delivery", () => {
    it("is blocked until every required report exists and has passed scanning", async () => {
      const orderId = await fx.paidOrder(buyer);
      const sellerId = await fx.seller("deliverer");
      await fx.book(orderId, sellerId);
      await fx.report(orderId, sellerId, "ai_report");
      await expect(fx.deliver(orderId)).rejects.toThrow(/similarity_report, screenshot/);
      await fx.report(orderId, sellerId, "similarity_report");
      await fx.report(orderId, sellerId, "screenshot", "infected");
      await expect(fx.deliver(orderId)).rejects.toThrow(/Missing reports: screenshot/);
      expect(await statusOf(orderId)).toBe("assigned");
    });

    it("refuses an impossible status change", async () => {
      const orderId = await fx.order(buyer);
      await expect(
        service(
          "update public.orders set status = 'completed', completed_at = now() where id = $1",
          [orderId],
        ),
      ).rejects.toThrow(/cannot change from/);
    });
  });

  describe("pay later", () => {
    it("requires approval and blocks a sixth unpaid order", async () => {
      const repeat = await fx.buyer("pay-later");
      const orders = [];
      for (let i = 0; i < 6; i += 1) orders.push(await fx.order(repeat));
      await expect(fx.release(orders[0]!, "pay_later")).rejects.toThrow(/not approved/);
      await service(
        "insert into public.pay_later_accounts (buyer_id, approved_by) values ($1, $2)",
        [repeat, fx.adminId],
      );
      const results = await Promise.allSettled(
        orders.map((id) => fx.release(id, "pay_later")),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(5);
    });
  });

  describe("website credit", () => {
    const entry = (buyerId: string, amount: number, key: string, orderId: string) =>
      service(
        `insert into public.credit_ledger
           (buyer_id, amount_kes_cents, entry_type, order_id, idempotency_key)
         values ($1, $2, $3, $4, $5)`,
        [buyerId, amount, amount > 0 ? "cancellation_credit" : "order_spend", orderId, key],
      );

    it("cannot be overspent by simultaneous requests", async () => {
      const spender = await fx.buyer("spender");
      const source = await fx.order(spender);
      const targets = [await fx.order(spender), await fx.order(spender)];
      await entry(spender, 30000, "cancel-source-1", source);
      const results = await Promise.allSettled(
        targets.map((id, i) => entry(spender, -30000, `spend-${i}-aaaa`, id)),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    });

    it("credits a cancelled order only once and keeps every entry", async () => {
      const owner = await fx.buyer("credited");
      const orderId = await fx.order(owner);
      await entry(owner, 30000, "cancel-once-1", orderId);
      await expect(entry(owner, 30000, "cancel-once-2", orderId)).rejects.toThrow(
        /one_cancellation_credit/,
      );
      await expect(
        db.pool.query("update public.credit_ledger set amount_kes_cents = 1"),
      ).rejects.toThrow(/not permitted/);
      // A table that subscriptions refer to cannot be truncated at all; with CASCADE the
      // ledger's own guard refuses.
      await expect(db.pool.query("truncate public.credit_ledger")).rejects.toThrow(
        /not permitted|cannot truncate/,
      );
      await expect(db.pool.query("truncate public.credit_ledger cascade")).rejects.toThrow(
        /not permitted/,
      );
    });

    it("stops an account with buyer activity becoming a checker", async () => {
      const active = await fx.buyer("has-orders");
      await fx.order(active);
      await expect(
        service("update public.profiles set role = 'seller' where id = $1", [active]),
      ).rejects.toThrow(/cannot become a seller/);
    });
  });

  describe("separation of buying and selling", () => {
    it("stops a checker with jobs becoming a buyer", async () => {
      const sellerId = await fx.seller("switcher");
      await fx.book(await fx.paidOrder(buyer), sellerId);
      await expect(
        service("update public.profiles set role = 'buyer' where id = $1", [sellerId]),
      ).rejects.toThrow(/cannot become a buyer/);
    });

    it("keeps the required reports of a check type fixed", async () => {
      await expect(
        service("update public.service_types set required_report_kinds = '{ai_report}'"),
      ).rejects.toThrow(/cannot be changed/);
    });
  });

  describe("earnings, claims and audit", () => {
    it("ties earnings to the agreed rate and keeps paid records final", async () => {
      const sellerId = await fx.seller("earner");
      const orderId = await fx.deliveredOrder(buyer, sellerId);
      const insert = (amount: number) =>
        service(
          `insert into public.seller_earnings (seller_id, order_id, amount_kes_cents)
           values ($1, $2, $3)`,
          [sellerId, orderId, amount],
        );
      await expect(insert(99999)).rejects.toThrow(/agreed rate/);
      await insert(15000);
      await expect(insert(15000)).rejects.toThrow(/one_live_per_order/);
      await expect(
        db.pool.query("delete from public.seller_earnings where order_id = $1", [orderId]),
      ).rejects.toThrow(/not permitted/);
    });

    it("treats suspected fakes and leaks as serious", async () => {
      const sellerId = await fx.seller("claimed");
      const orderId = await fx.deliveredOrder(buyer, sellerId);
      await expect(
        service(
          `insert into public.claims
             (order_id, buyer_id, seller_id, category, severity, description,
              seller_response_due_at)
           values ($1, $2, $3, 'privacy_leak', 'standard', 'Fixture description',
             now() + interval '30 minutes')`,
          [orderId, buyer, sellerId],
        ),
      ).rejects.toThrow(/claims_serious_categories/);
    });

    it("audits sensitive changes automatically and keeps the log unchangeable", async () => {
      const sellerId = await fx.seller("audited");
      await db.asService(async (c) => {
        await c.query("select set_config('app.actor_id', $1, true)", [fx.adminId]);
        await c.query(
          `update public.seller_profiles
           set status = 'suspended', suspended_at = now(), suspension_reason = 'fixture'
           where user_id = $1`,
          [sellerId],
        );
      });
      const { rows } = await db.pool.query(
        `select actor_id, metadata from public.audit_logs
         where action = 'seller_profiles.update' and entity_id = $1`,
        [sellerId],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].actor_id).toBe(fx.adminId);
      expect(rows[0].metadata.old.status).toBe("active");
      expect(rows[0].metadata.new.status).toBe("suspended");
      await expect(db.pool.query("delete from public.audit_logs")).rejects.toThrow(
        /not permitted/,
      );
    });
  });
});
