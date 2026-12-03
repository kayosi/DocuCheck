import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase, type TestDatabase } from "./harness";

// Phase 6 changes orders, reports and claims. It must apply to a database that
// already holds a delivered order, a report and a claim from Phase 5.

const PHASE_5 = "20261130000200_booking.sql";

describe("upgrading a Phase 5 database that holds a delivered order", () => {
  let db: TestDatabase;
  let orderId: string;
  let claimId: string;

  beforeAll(async () => {
    db = await createTestDatabase({ upTo: PHASE_5 });
    const user = async (name: string) =>
      (
        await db.pool.query<{ id: string }>(
          `insert into auth.users (email, email_confirmed_at, raw_user_meta_data)
           values ($1, now(), '{}') returning id`,
          [`${name}@fixture.test`],
        )
      ).rows[0]!.id;
    const buyer = await user("up6-buyer");
    const seller = await user("up6-seller");
    const type = (
      await db.pool.query<{ id: string }>(
        `insert into public.service_types (code, name, required_report_kinds)
         values ('up6_check', 'Upgrade check', '{ai_report}') returning id`,
      )
    ).rows[0]!.id;

    // Seed history directly: the Phase 5 workflow that produced it is not the
    // subject of this test, and its triggers would refuse an out-of-order insert.
    const client = await db.pool.connect();
    try {
      await client.query("set session_replication_role = replica");
      orderId = (
        await client.query<{ id: string }>(
          `insert into public.orders
             (buyer_id, service_type_id, status, buyer_deadline_at, access_basis,
              access_granted_at, assigned_seller_id, upload_due_at, delivered_at)
           values ($1, $2, 'delivered', now() + interval '3 hours', 'verified_payment',
                   now() - interval '2 hours', $3, now() - interval '30 minutes',
                   now() - interval '10 minutes') returning id`,
          [buyer, type, seller],
        )
      ).rows[0]!.id;
      await client.query(
        `insert into public.reports
           (order_id, seller_id, kind, storage_path, original_filename, mime_type,
            size_bytes, sha256)
         values ($1, $2, 'ai_report', $3, 'ai.pdf', 'application/pdf', 1000, $4)`,
        [orderId, seller, `vault/${orderId}/ai-report.pdf`, "a".repeat(64)],
      );
      claimId = (
        await client.query<{ id: string }>(
          `insert into public.claims
             (order_id, buyer_id, seller_id, category, description, seller_response_due_at)
           values ($1, $2, $3, 'incorrect_report', 'Old claim from phase five.',
                   now() + interval '20 minutes') returning id`,
          [orderId, buyer, seller],
        )
      ).rows[0]!.id;
    } finally {
      await client.query("set session_replication_role = origin");
      client.release();
    }

    await db.migrateRest();
  });

  afterAll(() => db?.drop());

  it("gives the delivered order a review window that ends 30 minutes after delivery", async () => {
    const { rows } = await db.pool.query(
      `select review_ends_at = delivered_at + interval '30 minutes' as exact
       from public.orders where id = $1`,
      [orderId],
    );
    expect(rows).toEqual([{ exact: true }]);
  });

  it("keeps the old claim and fills the new columns with safe values", async () => {
    const { rows } = await db.pool.query(
      "select status, category, source from public.claims where id = $1",
      [claimId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "open", category: "incorrect_report" });
    expect(rows[0].source).toBe("buyer");
  });
});
