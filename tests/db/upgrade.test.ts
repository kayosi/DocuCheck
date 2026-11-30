import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase, type TestDatabase } from "./harness";

// Migrations must also apply to a database that already holds records: an empty
// database does not exercise what they do with existing rows.

const PHASE_3 = "20261128000200_buyer_orders.sql";

describe("upgrading a Phase 3 database that holds data", () => {
  let db: TestDatabase;
  let admin: string;

  beforeAll(async () => {
    db = await createTestDatabase({ upTo: PHASE_3 });
    const q = async (sql: string, values: unknown[] = []) =>
      (await db.pool.query<{ id: string }>(sql, values)).rows[0]!;
    const user = async (name: string) =>
      (
        await q(
          `insert into auth.users (email, email_confirmed_at, raw_user_meta_data)
           values ($1, now(), '{}') returning id`,
          [`${name}@fixture.test`],
        )
      ).id;

    admin = await user("upgrade-admin");
    await db.pool.query("update public.profiles set role = 'admin' where id = $1", [admin]);
    const buyer = await user("upgrade-buyer");
    const type = (
      await q(`insert into public.service_types (code, name, required_report_kinds)
               values ('upgrade_check', 'Upgrade check', '{ai_report}') returning id`)
    ).id;
    await db.pool.query(
      `insert into public.payment_methods (currency, name, receiver, created_by)
       values ('KES', 'Fixture money', 'FIXTURE-0000', $1)`,
      [admin],
    );
    const order = async () => {
      const { id } = await q(
        `insert into public.orders (buyer_id, service_type_id, buyer_deadline_at)
         values ($1, $2, now() + interval '6 hours') returning id`,
        [buyer, type],
      );
      await db.pool.query(
        `insert into public.order_charges
           (order_id, buyer_id, price_kes_cents, kes_per_usdt, price_usdt)
         values ($1, $2, 30000, 129.5, 2.32)`,
        [id, buyer],
      );
      return id;
    };

    await order();
    const cancelled = await order();
    await db.pool.query(
      `update public.orders
       set status = 'cancelled', cancelled_at = now(), cancellation_reason = 'Fixture'
       where id = $1`,
      [cancelled],
    );
    await db.pool.query(
      "update public.order_charges set voided_at = now() where order_id = $1",
      [cancelled],
    );
    await db.pool.query(
      `insert into public.credit_ledger
         (buyer_id, amount_kes_cents, entry_type, note, idempotency_key, created_by)
       values ($1, 700, 'admin_adjustment', 'Upgrade fixture', 'upgrade-credit-1', $2)`,
      [buyer, admin],
    );

    await db.migrateRest();
  });

  afterAll(() => db?.drop());

  it("posts existing records to a ledger that agrees with them", async () => {
    const checks = await db.asUser(admin, async (c) =>
      (await c.query("select check_name, passed from public.admin_ledger_check()")).rows,
    );
    expect(checks).toHaveLength(5);
    expect(checks.filter((check) => !check.passed)).toEqual([]);
    const { rows } = await db.pool.query("select event from public.ledger_journal");
    expect(rows).toEqual([{ event: "credit_adjusted" }]);
  });

  it("gives unpaid orders payment instructions, and cancelled ones none", async () => {
    const { rows } = await db.pool.query(
      `select o.status, count(r.id)::int as requests
       from public.orders o
       left join public.payment_requests r on r.order_id = o.id
       group by o.id, o.status order by o.status`,
    );
    expect(rows).toEqual([
      { status: "awaiting_payment", requests: 1 },
      { status: "cancelled", requests: 0 },
    ]);
  });
});
