import { randomUUID, createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import pg from "pg";

const ROOT = join(import.meta.dirname, "..", "..");
const MIGRATIONS = join(ROOT, "supabase", "migrations");
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export type Client = pg.PoolClient;

/**
 * Creates a throwaway database with the Supabase stand-in and every migration
 * applied. With `upTo`, stops after that file; `migrateRest` applies the others.
 */
export async function createTestDatabase({ upTo }: { upTo?: string } = {}) {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  if (!LOCAL_HOSTS.has(url.hostname)) {
    throw new Error("TEST_DATABASE_URL must point at a local PostgreSQL server");
  }
  const name = `docucheck_test_${randomUUID().replaceAll("-", "").slice(0, 16)}`;

  const server = new pg.Client({ connectionString: url.toString() });
  await server.connect();
  await server.query(`create database ${name}`);

  url.pathname = `/${name}`;
  const pool = new pg.Pool({ connectionString: url.toString(), max: 6 });

  async function drop() {
    await pool.end();
    // pool.end() can resolve before the server has closed every session, and
    // terminating one of those raises an error inside the test runner.
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { rows } = await server.query(
        "select 1 from pg_stat_activity where datname = $1",
        [name],
      );
      if (rows.length === 0) break;
      await sleep(20);
    }
    await server.query(`drop database if exists ${name} with (force)`);
    await server.end();
  }

  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
  // Each file in its own transaction, as the Supabase CLI applies them.
  async function migrate(selected: string[]) {
    for (const file of selected) {
      await pool.query(`begin;\n${readFileSync(join(MIGRATIONS, file), "utf8")}\ncommit;`);
    }
  }
  const first = upTo ? files.filter((file) => file <= upTo) : files;

  try {
    await pool.query(readFileSync(join(import.meta.dirname, "supabase-shim.sql"), "utf8"));
    await migrate(first);
  } catch (error) {
    await drop();
    throw error;
  }

  async function transaction<T>(
    role: "anon" | "authenticated" | "service_role",
    userId: string | null,
    commit: boolean,
    run: (client: Client) => Promise<T>,
  ): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(`set local role ${role}`);
      await client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
      const result = await run(client);
      await client.query(commit ? "commit" : "rollback");
      return result;
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }

  return {
    pool,
    drop,
    migrateRest: () => migrate(files.slice(first.length)),
    /** Runs as a signed-in user; always rolled back. */
    asUser: <T>(userId: string, run: (c: Client) => Promise<T>) =>
      transaction("authenticated", userId, false, run),
    asAnon: <T>(run: (c: Client) => Promise<T>) => transaction("anon", null, false, run),
    /** Runs as a signed-in user and commits, like a real request. */
    asUserCommit: <T>(userId: string, run: (c: Client) => Promise<T>) =>
      transaction("authenticated", userId, true, run),
    /** Runs as the application server and commits. */
    asService: <T>(run: (c: Client) => Promise<T>) => transaction("service_role", null, true, run),
  };
}

export type TestDatabase = Awaited<ReturnType<typeof createTestDatabase>>;

const fakeHash = (seed: string) => createHash("sha256").update(seed).digest("hex");

/** TEST FIXTURES ONLY. Builds records the same way server code would. */
export async function createFixtures(db: TestDatabase) {
  async function insertAuthUser(name: string, metadata: object = {}) {
    const { rows } = await db.pool.query<{ id: string }>(
      `insert into auth.users (email, email_confirmed_at, raw_user_meta_data)
       values ($1, now(), $2) returning id`,
      [`${name}-${randomUUID()}@fixture.test`, { full_name: name, ...metadata }],
    );
    return rows[0]!.id;
  }

  const adminId = await insertAuthUser("fixture-admin");
  await db.pool.query("update public.profiles set role = 'admin' where id = $1", [adminId]);

  const serviceTypeId = await db.asService(async (c) => {
    const { rows } = await c.query<{ id: string }>(
      `insert into public.service_types (code, name, required_report_kinds)
       values ('fixture_check', 'Fixture check', '{ai_report,similarity_report,screenshot}')
       returning id`,
    );
    return rows[0]!.id;
  });

  const buyer = (name = "fixture-buyer") => insertAuthUser(name);

  async function seller(name = "fixture-seller") {
    const id = await insertAuthUser(name);
    await db.asService(async (c) => {
      await c.query("update public.profiles set role = 'seller' where id = $1", [id]);
      await c.query(
        `insert into public.seller_profiles (user_id, approved_by, delivery_minutes)
         values ($1, $2, 60)`,
        [id, adminId],
      );
    });
    return id;
  }

  /** An unpaid order priced at KES 300.00 with an exchange rate of 129.5000. */
  async function order(buyerId: string) {
    return db.asService(async (c) => {
      const { rows } = await c.query<{ id: string }>(
        `insert into public.orders (buyer_id, service_type_id, buyer_deadline_at)
         values ($1, $2, now() + interval '6 hours') returning id`,
        [buyerId, serviceTypeId],
      );
      const id = rows[0]!.id;
      await c.query(
        `insert into public.order_charges
           (order_id, buyer_id, price_kes_cents, kes_per_usdt, price_usdt)
         values ($1, $2, 30000, 129.5, 2.32)`,
        [id, buyerId],
      );
      return id;
    });
  }

  async function payment(
    orderId: string,
    buyerId: string,
    overrides: { txid?: string; status?: string; received?: string } = {},
  ) {
    const status = overrides.status ?? "verified";
    const verified = status === "verified";
    const txid = overrides.txid ?? `TX-${randomUUID()}`;
    const paidAt = new Date();
    // A verified payment must point at a trusted record of the money.
    let recordId: string | null = null;
    if (verified) {
      await db.pool.query(
        `insert into public.provider_transactions
           (provider, transaction_id, currency, amount, receiver, paid_at, source)
         values ('binance_pay', $1, 'KES', 300, 'fixture-receiver', $2, 'provider_record')
         on conflict (lower(transaction_id)) do nothing`,
        [txid, paidAt],
      );
      const { rows } = await db.pool.query<{ id: string; paid_at: Date }>(
        `select id, paid_at from public.provider_transactions
         where lower(transaction_id) = lower($1)`,
        [txid],
      );
      recordId = rows[0]!.id;
    }
    await db.asService((c) =>
      c.query(
        `insert into public.payments
           (order_id, buyer_id, provider, provider_transaction_id, status, currency,
            expected_amount, expected_receiver, received_currency, received_amount,
            received_by, paid_at, verification_source, verified_at, provider_record_id)
         values ($1, $2, 'binance_pay', $3, $4, 'KES', 300, 'fixture-receiver',
            $5, $6, $7, $8, $9, $10, $11)`,
        [
          orderId,
          buyerId,
          txid,
          status,
          verified ? "KES" : null,
          verified ? (overrides.received ?? "300") : null,
          verified ? "fixture-receiver" : null,
          verified ? paidAt : null,
          verified ? "provider_record" : null,
          verified ? new Date() : null,
          recordId,
        ],
      ),
    );
  }

  const release = (orderId: string, basis = "verified_payment") =>
    db.asService((c) =>
      c.query(
        `update public.orders
         set status = 'available', access_basis = $2, access_granted_at = now()
         where id = $1`,
        [orderId, basis],
      ),
    );

  async function paidOrder(buyerId: string) {
    const id = await order(buyerId);
    await payment(id, buyerId);
    await release(id);
    return id;
  }

  async function bookWith(client: Client, orderId: string, sellerId: string) {
    const result = await client.query(
      `update public.orders
       set status = 'assigned', assigned_seller_id = $2,
           upload_due_at = now() + interval '1 hour'
       where id = $1`,
      [orderId, sellerId],
    );
    await client.query(
      `insert into public.order_assignments
         (order_id, seller_id, agreed_rate_kes_cents, upload_due_at)
       values ($1, $2, 15000, now() + interval '1 hour')`,
      [orderId, sellerId],
    );
    return result;
  }

  const book = (orderId: string, sellerId: string) =>
    db.asService((c) => bookWith(c, orderId, sellerId));

  const document = (orderId: string, buyerId: string, scan: "clean" | "pending" = "clean") =>
    db.asService((c) =>
      c.query(
        `insert into public.documents
           (order_id, uploaded_by, storage_path, original_filename, mime_type,
            size_bytes, sha256, scan_status, scanned_at)
         values ($1, $2, $3, 'fixture.pdf', 'application/pdf', 100, $4, $5, $6)`,
        [
          orderId,
          buyerId,
          `fixtures/${randomUUID()}.pdf`,
          fakeHash(orderId),
          scan,
          scan === "clean" ? new Date() : null,
        ],
      ),
    );

  const report = (orderId: string, sellerId: string, kind: string, scan = "clean") =>
    db.asService((c) =>
      c.query(
        `insert into public.reports
           (order_id, seller_id, kind, storage_path, original_filename, mime_type,
            size_bytes, sha256, scan_status, scanned_at)
         values ($1, $2, $3, $4, 'report.pdf', 'application/pdf', 100, $5, $6, $7)`,
        [
          orderId,
          sellerId,
          kind,
          `fixtures/${randomUUID()}.pdf`,
          fakeHash(kind),
          scan,
          scan === "pending" ? null : new Date(),
        ],
      ),
    );

  const deliver = (orderId: string) =>
    db.asService((c) =>
      c.query(
        `update public.orders set status = 'delivered', delivered_at = now(),
           review_ends_at = now() + interval '30 minutes' where id = $1`,
        [orderId],
      ),
    );

  async function deliveredOrder(buyerId: string, sellerId: string) {
    const id = await paidOrder(buyerId);
    await book(id, sellerId);
    for (const kind of ["ai_report", "similarity_report", "screenshot"]) {
      await report(id, sellerId, kind);
    }
    await deliver(id);
    return id;
  }

  return {
    adminId,
    serviceTypeId,
    insertAuthUser,
    buyer,
    seller,
    order,
    payment,
    release,
    paidOrder,
    book,
    bookWith,
    document,
    report,
    deliver,
    deliveredOrder,
  };
}

export type Fixtures = Awaited<ReturnType<typeof createFixtures>>;
