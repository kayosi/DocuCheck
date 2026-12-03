import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createFixtures,
  createTestDatabase,
  type Fixtures,
  type TestDatabase,
} from "./harness";

describe("row level security", () => {
  let db: TestDatabase;
  let fx: Fixtures;
  let buyerA: string;
  let buyerB: string;
  let sellerA: string;
  let sellerB: string;
  let assignedOrder: string;
  let deliveredOrder: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    fx = await createFixtures(db);
    buyerA = await fx.buyer("buyer-a");
    buyerB = await fx.buyer("buyer-b");
    sellerA = await fx.seller("seller-a");
    sellerB = await fx.seller("seller-b");

    assignedOrder = await fx.paidOrder(buyerA);
    await fx.document(assignedOrder, buyerA);
    await fx.book(assignedOrder, sellerA);
    await fx.report(assignedOrder, sellerA, "ai_report");

    deliveredOrder = await fx.deliveredOrder(buyerA, sellerB);

    await db.asService(async (c) => {
      await c.query(
        `insert into public.buyer_prices
           (service_type_id, turnaround_minutes, price_kes_cents, created_by)
         values ($1, 60, 30000, $2)`,
        [fx.serviceTypeId, fx.adminId],
      );
      await c.query(
        "insert into public.exchange_rates (kes_per_usdt, set_by) values (129.5, $1)",
        [fx.adminId],
      );
      await c.query(
        `insert into public.seller_rates (seller_id, service_type_id, rate_kes_cents)
         values ($1, $2, 15000)`,
        [sellerA, fx.serviceTypeId],
      );
      await c.query(
        `insert into public.credit_ledger
           (buyer_id, amount_kes_cents, entry_type, note, idempotency_key, created_by)
         values ($1, 5000, 'admin_adjustment', 'fixture', 'fixture-credit-1', $2)`,
        [buyerA, fx.adminId],
      );
      await c.query(
        `insert into public.seller_earnings (seller_id, order_id, amount_kes_cents)
         values ($1, $2, 15000)`,
        [sellerB, deliveredOrder],
      );
    });
  });
  afterAll(async () => {
    await db?.drop();
  });

  const count = (userId: string, table: string) =>
    db.asUser(userId, async (c) => {
      const { rows } = await c.query(`select count(*)::int as n from public.${table}`);
      return rows[0].n as number;
    });

  /** The files a checker can reach, across every order. */
  const openFiles = (userId: string) =>
    db.asUser(userId, async (c) => {
      const { rows } = await c.query(
        `select o.id as order_id from public.orders o
         cross join lateral public.seller_job_documents(o.id)`,
      );
      return rows as { order_id: string }[];
    });

  it("creates a buyer profile even when sign-up metadata asks for another role", async () => {
    const id = await fx.insertAuthUser("intruder", { role: "admin" });
    const { rows } = await db.pool.query("select role from public.profiles where id = $1", [id]);
    expect(rows[0].role).toBe("buyer");
  });

  it("rejects anonymous reads", async () => {
    await expect(db.asAnon((c) => c.query("select * from public.orders"))).rejects.toThrow(
      /permission denied/,
    );
  });

  it("isolates buyers from each other", async () => {
    for (const table of [
      "orders",
      "order_charges",
      "documents",
      "payments",
      "credit_ledger",
      "buyer_credit_balances",
    ]) {
      expect(await count(buyerA, table), `own ${table}`).toBeGreaterThan(0);
      expect(await count(buyerB, table), `other buyer ${table}`).toBe(0);
    }
    expect(await count(buyerB, "profiles")).toBe(1);
  });

  it("gives buyers reports only through the delivery function", async () => {
    // The row carries the checker's id and file name.
    expect(await count(buyerA, "reports")).toBe(0);
    expect(await count(sellerB, "reports")).toBe(0);
    const own = await db.asUser(buyerA, async (c) =>
      (await c.query("select * from public.buyer_order_reports($1)", [deliveredOrder])).rows,
    );
    expect(own).toHaveLength(3);
    expect(Object.keys(own[0]).sort()).toEqual([
      "delivered_at",
      "kind",
      "mime_type",
      "order_number",
      "report_id",
      "size_bytes",
      "storage_path",
      "version",
    ]);
    const other = await db.asUser(buyerB, async (c) =>
      (await c.query("select * from public.buyer_order_reports($1)", [deliveredOrder])).rows,
    );
    expect(other).toEqual([]);
  });

  it("never shows buyer prices or buyer money to checkers", async () => {
    for (const table of [
      "buyer_prices",
      "exchange_rates",
      "order_charges",
      "payments",
      "credit_ledger",
      "pay_later_accounts",
    ]) {
      expect(await count(sellerA, table), table).toBe(0);
      expect(await count(sellerB, table), table).toBe(0);
    }
  });

  it("never shows checker rates or earnings to buyers", async () => {
    for (const table of [
      "seller_rates",
      "order_assignments",
      "seller_earnings",
      "seller_payouts",
      "seller_profiles",
    ]) {
      expect(await count(buyerA, table), table).toBe(0);
    }
    expect(await count(sellerA, "seller_rates")).toBe(1);
    expect(await count(sellerB, "seller_earnings")).toBe(1);
    expect(await count(sellerA, "seller_earnings")).toBe(0);
  });

  it("shows a checker only their own orders, documents and reports", async () => {
    const seen = await db.asUser(sellerA, async (c) => ({
      orders: (await c.query("select id from public.orders")).rows.map((r) => r.id),
      reports: (await c.query("select order_id from public.reports")).rows,
      assignments: (await c.query("select seller_id from public.order_assignments")).rows,
    }));
    expect(seen.orders).toEqual([assignedOrder]);
    expect(await openFiles(sellerA)).toEqual([{ order_id: assignedOrder }]);
    expect(seen.reports).toEqual([]);
    expect(seen.assignments).toEqual([{ seller_id: sellerA }]);
  });

  it("never lets a checker read a document row, even for a job they hold", async () => {
    // The row carries the buyer's file name and id.
    expect(await count(sellerA, "documents")).toBe(0);
    expect(await count(sellerB, "documents")).toBe(0);
    const [file] = await db.asUser(sellerA, async (c) =>
      (await c.query("select * from public.seller_job_documents($1)", [assignedOrder])).rows,
    );
    expect(Object.keys(file).sort()).toEqual([
      "document_id",
      "mime_type",
      "order_number",
      "size_bytes",
      "storage_path",
    ]);
    expect(await openFiles(buyerA)).toEqual([]);
    await expect(
      db.asAnon((c) =>
        c.query("select * from public.seller_job_documents($1)", [assignedOrder]),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("hides reports from the buyer until delivery", async () => {
    const reports = await db.asUser(buyerA, async (c) => ({
      pending: (await c.query("select * from public.buyer_order_reports($1)", [assignedOrder])).rows,
      delivered: (await c.query("select * from public.buyer_order_reports($1)", [deliveredOrder])).rows,
    }));
    expect(reports.pending).toEqual([]);
    expect(reports.delivered).toHaveLength(3);
  });

  it("hides unscanned documents from the assigned checker", async () => {
    const orderId = await fx.paidOrder(buyerB);
    await fx.document(orderId, buyerB, "pending");
    const checker = await fx.seller("seller-scan");
    await fx.book(orderId, checker);
    expect(await openFiles(checker)).toEqual([]);
    expect(await count(buyerB, "documents")).toBe(1);
  });

  it("removes document access from a suspended checker", async () => {
    const orderId = await fx.paidOrder(buyerB);
    await fx.document(orderId, buyerB);
    const checker = await fx.seller("seller-suspend");
    await fx.book(orderId, checker);
    expect(await openFiles(checker)).toHaveLength(1);

    await db.asService((c) =>
      c.query(
        `update public.seller_profiles
         set status = 'suspended', suspended_at = now(), suspension_reason = 'fixture'
         where user_id = $1`,
        [checker],
      ),
    );
    expect(await openFiles(checker)).toEqual([]);
    expect(await count(checker, "reports")).toBe(0);
  });

  it("removes document access once an order is completed", async () => {
    const checker = await fx.seller("seller-complete");
    const buyer = await fx.buyer("buyer-complete");
    const orderId = await fx.paidOrder(buyer);
    await fx.document(orderId, buyer);
    await fx.book(orderId, checker);
    for (const kind of ["ai_report", "similarity_report", "screenshot"]) {
      await fx.report(orderId, checker, kind);
    }
    await fx.deliver(orderId);
    expect(await openFiles(checker)).toHaveLength(1);

    await db.asService((c) =>
      c.query(
        "update public.orders set status = 'completed', completed_at = now() where id = $1",
        [orderId],
      ),
    );
    expect(await openFiles(checker)).toEqual([]);
  });

  it("removes report access from a checker once the order is taken back", async () => {
    const buyer = await fx.buyer("buyer-reopen");
    const checker = await fx.seller("seller-reopen");
    const orderId = await fx.paidOrder(buyer);
    await fx.book(orderId, checker);
    await fx.report(orderId, checker, "similarity_report");
    expect(await count(checker, "reports")).toBe(0);

    await db.asService((c) =>
      c.query(
        `update public.orders set status = 'available', assigned_seller_id = null,
           upload_due_at = null where id = $1`,
        [orderId],
      ),
    );
    expect(await count(checker, "orders")).toBe(0);
  });

  it("denies a suspended account everything except its own profile", async () => {
    const buyer = await fx.buyer("buyer-suspended");
    await fx.order(buyer);
    await db.asService((c) =>
      c.query("update public.profiles set status = 'suspended' where id = $1", [buyer]),
    );
    expect(await count(buyer, "orders")).toBe(0);
    expect(await count(buyer, "service_types")).toBe(0);
    expect(await count(buyer, "profiles")).toBe(1);
    const update = await db.asUser(buyer, (c) =>
      c.query("update public.profiles set full_name = 'changed' where id = $1", [buyer]),
    );
    expect(update.rowCount).toBe(0);
  });

  it("stops users changing their role or status", async () => {
    for (const assignment of ["role = 'admin'", "status = 'active'"]) {
      await expect(
        db.asUser(buyerA, (c) =>
          c.query(`update public.profiles set ${assignment} where id = $1`, [buyerA]),
        ),
      ).rejects.toThrow(/permission denied/);
    }
  });

  it("lets users edit only their own name and phone", async () => {
    const own = await db.asUser(buyerA, (c) =>
      c.query("update public.profiles set full_name = 'New name' where id = $1", [buyerA]),
    );
    const other = await db.asUser(buyerA, (c) =>
      c.query("update public.profiles set full_name = 'Hijacked' where id = $1", [buyerB]),
    );
    expect(own.rowCount).toBe(1);
    expect(other.rowCount).toBe(0);
  });

  it("blocks direct writes from the browser", async () => {
    await expect(
      db.asUser(buyerA, (c) => c.query("update public.orders set status = 'completed'")),
    ).rejects.toThrow(/permission denied/);
    await expect(
      db.asUser(buyerA, (c) =>
        c.query(
          `insert into public.credit_ledger
             (buyer_id, amount_kes_cents, entry_type, note, idempotency_key, created_by)
           values ($1, 100000, 'admin_adjustment', 'x', 'self-credit-1', $1)`,
          [buyerA],
        ),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("reserves the audit log and status history for administrators", async () => {
    for (const table of ["audit_logs", "order_status_history"]) {
      expect(await count(buyerA, table)).toBe(0);
      expect(await count(sellerA, table)).toBe(0);
      expect(await count(fx.adminId, table)).toBeGreaterThan(0);
    }
  });

  it("gives the administrator full visibility", async () => {
    const { rows } = await db.pool.query("select count(*)::int as n from public.orders");
    expect(await count(fx.adminId, "orders")).toBe(rows[0].n);
  });

  it("keeps administrator creation away from the application", async () => {
    for (const run of [
      () => db.asUser(buyerA, (c) => c.query("select private.grant_admin('x@y.test')")),
      () => db.asService((c) => c.query("select private.grant_admin('x@y.test')")),
    ]) {
      await expect(run()).rejects.toThrow(/permission denied/);
    }
  });

  it("lets the database owner promote a confirmed, unused account", async () => {
    const id = await fx.insertAuthUser("new-admin");
    const { rows } = await db.pool.query("select email from auth.users where id = $1", [id]);
    await db.pool.query("select private.grant_admin($1)", [rows[0].email]);
    const result = await db.pool.query("select role from public.profiles where id = $1", [id]);
    expect(result.rows[0].role).toBe("admin");
  });
});
