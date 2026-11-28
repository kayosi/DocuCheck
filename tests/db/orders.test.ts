import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createFixtures, createTestDatabase, type Fixtures, type TestDatabase } from "./harness";

const HASH = "a".repeat(64);
const PDF = "application/pdf";

describe("buyer ordering", () => {
  let db: TestDatabase;
  let fx: Fixtures;
  let admin: string;
  let type: string;
  let priceId: string;
  let rateId: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    fx = await createFixtures(db);
    admin = fx.adminId;
    type = fx.serviceTypeId;
    rateId = String(await value(admin, "public.set_exchange_rate(129.5)"));
    priceId = await setPrice(60, 30000);
    await value(admin, "public.set_payment_method('USDT', 'Fixture wallet', 'receiver-u', '')");
  });
  afterAll(async () => {
    await db?.drop();
  });

  const run = (userId: string, sql: string, values: unknown[] = []) =>
    db.asUserCommit(userId, async (c) => (await c.query(sql, values)).rows);
  const value = async (userId: string, expression: string, values: unknown[] = []) =>
    (await run(userId, `select ${expression} as v`, values))[0]!.v;
  const row = async (sql: string, values: unknown[] = []) =>
    (await db.pool.query(sql, values)).rows[0];

  async function setPrice(minutes: number, cents: number, serviceType = type) {
    return (await value(admin, "public.set_buyer_price($1, $2, $3)", [
      serviceType,
      minutes,
      cents,
    ])) as string;
  }

  const register = async (buyer: string, size = 1000, name = "essay.pdf") =>
    (
      await run(buyer, "select * from public.register_upload($1, $2, $3)", [name, PDF, size])
    )[0] as { upload_id: string; incoming_path: string };

  const inspect = (uploadId: string, accepted = true, scan = "pending") =>
    db.asService((c) =>
      c.query("select public.record_upload_inspection($1, $2, $3, $4, $5, $6)", [
        uploadId,
        accepted,
        HASH,
        scan,
        `orders/${randomUUID()}`,
        accepted ? null : "Fixture rejection",
      ]),
    );

  async function verifiedUpload(buyer: string) {
    const { upload_id } = await register(buyer);
    await inspect(upload_id);
    return upload_id;
  }

  const place = (
    buyer: string,
    upload: string,
    options: { price?: string; rate?: string; screenshot?: boolean; note?: string } = {},
  ) =>
    value(buyer, "public.place_order($1, $2, $3, $4, $5)", [
      upload,
      options.price ?? priceId,
      options.rate ?? rateId,
      options.screenshot ?? false,
      options.note ?? "",
    ]) as Promise<string>;

  const newOrder = async (buyer: string) => place(buyer, await verifiedUpload(buyer));
  const cancel = (buyer: string, order: string) =>
    value(buyer, "public.cancel_order($1)", [order]);

  describe("pricing", () => {
    it("is controlled by the administrator and audited", async () => {
      const buyer = await fx.buyer();
      for (const [actor, sql] of [
        [buyer, `public.set_buyer_price('${type}', 120, 100)`],
        [await fx.seller(), "public.set_exchange_rate(1)"],
        [buyer, "public.set_payment_method('KES', 'Mine', '12345', '')"],
        [buyer, `public.retire_buyer_price('${priceId}')`],
      ] as const) {
        await expect(value(actor, sql)).rejects.toMatchObject({ code: "DC403" });
      }
      await expect(
        db.asUser(buyer, (c) => c.query("update public.buyer_prices set price_kes_cents = 1")),
      ).rejects.toThrow(/permission denied/);
      expect(
        await row(
          "select actor_id from public.audit_logs where action = 'buyer_price.set' limit 1",
        ),
      ).toEqual({ actor_id: admin });
    });

    it("keeps one current price per check and turnaround", async () => {
      await setPrice(240, 20000);
      await setPrice(240, 25000);
      expect(
        await row(
          `select count(*)::int as n, max(price_kes_cents)::int as price
           from public.buyer_prices where turnaround_minutes = 240 and retired_at is null`,
        ),
      ).toEqual({ n: 1, price: 25000 });
      await expect(setPrice(240, 25000)).rejects.toMatchObject({ code: "DC409" });
      await expect(setPrice(10, 25000)).rejects.toMatchObject({ code: "DC422" });
    });

    it("keeps one current payment method per currency, hidden from checkers", async () => {
      await value(admin, "public.set_payment_method('KES', 'Fixture A', 'receiver-a', '')");
      await value(admin, "public.set_payment_method('KES', 'Fixture B', 'receiver-b', '')");
      const buyer = await fx.buyer();
      expect(
        (
          await run(buyer, "select receiver from public.payment_methods order by receiver")
        ).map((r) => r.receiver),
      ).toEqual(["receiver-b", "receiver-u"]);
      expect(await run(await fx.seller(), "select 1 from public.payment_methods")).toEqual([]);
    });
  });

  describe("uploads", () => {
    it("belong to the buyer who registered them, in that buyer's own folder", async () => {
      const buyer = await fx.buyer();
      const { upload_id, incoming_path } = await register(buyer);
      expect(incoming_path).toBe(`incoming/${buyer}/${upload_id}`);
      const other = await fx.buyer();
      expect(await run(other, "select 1 from public.document_uploads")).toEqual([]);
      await inspect(upload_id);
      await expect(place(other, upload_id)).rejects.toMatchObject({ code: "DC404" });
    });

    it("reject unsupported files, oversize files and unsafe names", async () => {
      const buyer = await fx.buyer();
      await expect(register(buyer, 26214401)).rejects.toMatchObject({ code: "DC422" });
      await expect(register(buyer, 10, "../x.pdf")).rejects.toThrow(/check constraint/);
      await expect(
        value(buyer, "public.register_upload('a.exe', 'application/x-msdownload', 5)"),
      ).rejects.toThrow(/check constraint/);
      await expect(register(await fx.seller())).rejects.toMatchObject({ code: "DC403" });
    });

    it("are limited per hour", async () => {
      const buyer = await fx.buyer();
      for (let i = 0; i < 20; i += 1) await register(buyer);
      await expect(register(buyer)).rejects.toMatchObject({ code: "DC429" });
    });

    it("cannot be marked as inspected or scanned by any user", async () => {
      const buyer = await fx.buyer();
      const { upload_id } = await register(buyer);
      for (const actor of [buyer, admin]) {
        await expect(
          value(
            actor,
            `public.record_upload_inspection('${upload_id}', true, '${HASH}', 'clean', 'orders/x')`,
          ),
        ).rejects.toThrow(/permission denied/);
        await expect(
          value(actor, `public.record_document_scan('${upload_id}', 'clean')`),
        ).rejects.toThrow(/permission denied/);
      }
      await expect(place(buyer, upload_id)).rejects.toMatchObject({ code: "DC409" });
    });

    it("cannot be used when rejected, infected or expired", async () => {
      const buyer = await fx.buyer();
      const rejected = (await register(buyer)).upload_id;
      await inspect(rejected, false);
      await expect(place(buyer, rejected)).rejects.toMatchObject({ code: "DC409" });
      await expect(inspect(rejected)).rejects.toMatchObject({ code: "DC409" });

      const infected = (await register(buyer)).upload_id;
      await inspect(infected, true, "infected");
      await expect(place(buyer, infected)).rejects.toMatchObject({ code: "DC409" });

      const expired = await verifiedUpload(buyer);
      await db.pool.query(
        "update public.document_uploads set expires_at = now() where id = $1",
        [expired],
      );
      await expect(place(buyer, expired)).rejects.toMatchObject({ code: "DC409" });
    });
  });

  describe("placing an order", () => {
    it("snapshots the price, links the document and records history", async () => {
      const buyer = await fx.buyer();
      const order = await place(buyer, await verifiedUpload(buyer), {
        screenshot: true,
        note: "  Show the summary page  ",
      });
      expect(
        await row(
          `select o.status, o.buyer_id, o.requires_screenshot, o.evidence_note,
             extract(epoch from o.buyer_deadline_at - o.created_at)::int as seconds,
             c.price_kes_cents::int as cents, c.price_usdt::float as usdt,
             d.uploaded_by, d.scan_status, d.storage_path like 'orders/%' as vaulted,
             h.changed_by, h.reason
           from public.orders o
           join public.order_charges c on c.order_id = o.id
           join public.documents d on d.order_id = o.id
           join public.order_status_history h on h.order_id = o.id
           where o.id = $1`,
          [order],
        ),
      ).toEqual({
        status: "awaiting_payment",
        buyer_id: buyer,
        requires_screenshot: true,
        evidence_note: "Show the summary page",
        seconds: 3600,
        cents: 30000,
        usdt: 2.32,
        uploaded_by: buyer,
        scan_status: "pending",
        vaulted: true,
        changed_by: buyer,
        reason: "Order placed",
      });
    });

    it("creates one order however many times it is submitted", async () => {
      const buyer = await fx.buyer();
      const upload = await verifiedUpload(buyer);
      const [a, b] = await Promise.all([place(buyer, upload), place(buyer, upload)]);
      expect(a).toBe(b);
      expect(
        await row("select count(*)::int as n from public.orders where buyer_id = $1", [buyer]),
      ).toEqual({ n: 1 });
    });

    it("refuses an outdated price, exchange rate or retired check type", async () => {
      const buyer = await fx.buyer();
      const upload = await verifiedUpload(buyer);
      const old = await setPrice(480, 10000);
      await setPrice(480, 11000);
      await expect(place(buyer, upload, { price: old })).rejects.toMatchObject({
        code: "DC409",
      });
      await expect(place(buyer, upload, { rate: "999999" })).rejects.toMatchObject({
        code: "DC409",
      });

      const retired = await value(
        admin,
        "public.create_check_type('gone_check', 'Gone check', '', '{ai_report}')",
      );
      const gone = await setPrice(60, 100, retired as string);
      await value(admin, "public.set_check_type_active($1, false)", [retired]);
      await expect(place(buyer, upload, { price: gone })).rejects.toMatchObject({
        code: "DC409",
      });
      // The same upload still works once the buyer confirms current prices.
      await expect(place(buyer, upload)).resolves.toEqual(expect.any(String));
    });

    it("limits unpaid orders to ten", async () => {
      const buyer = await fx.buyer();
      for (let i = 0; i < 10; i += 1) await newOrder(buyer);
      await expect(newOrder(buyer)).rejects.toMatchObject({ code: "DC429" });
    });

    it("cannot be changed afterwards", async () => {
      const order = await newOrder(await fx.buyer());
      await expect(
        db.asService((c) =>
          c.query("update public.orders set requires_screenshot = true where id = $1", [order]),
        ),
      ).rejects.toThrow(/cannot be changed/i);
    });

    it("is private to its buyer, including the timeline and document", async () => {
      const buyer = await fx.buyer();
      const order = await newOrder(buyer);
      expect(await run(buyer, "select to_status from public.order_timeline($1)", [order])).toEqual(
        [{ to_status: "awaiting_payment" }],
      );
      for (const outsider of [await fx.buyer(), await fx.seller()]) {
        expect(await run(outsider, "select * from public.order_timeline($1)", [order])).toEqual(
          [],
        );
        for (const table of ["orders", "documents", "order_charges", "document_uploads"]) {
          const column = table === "orders" ? "id" : "order_id";
          expect(
            await run(outsider, `select 1 from public.${table} where ${column} = $1`, [order]),
          ).toEqual([]);
        }
      }
    });
  });

  describe("cancellation", () => {
    it("is allowed for the buyer's own unpaid order and voids the charge", async () => {
      const buyer = await fx.buyer();
      const order = await newOrder(buyer);
      await expect(cancel(await fx.buyer(), order)).rejects.toMatchObject({ code: "DC404" });
      await cancel(buyer, order);
      await cancel(buyer, order);
      expect(
        await row(
          `select o.status, o.cancellation_reason, c.voided_at is not null as voided,
             (select count(*)::int from public.order_status_history h
               where h.order_id = o.id) as events
           from public.orders o join public.order_charges c on c.order_id = o.id
           where o.id = $1`,
          [order],
        ),
      ).toEqual({
        status: "cancelled",
        cancellation_reason: "Cancelled by buyer",
        voided: true,
        events: 2,
      });
      await expect(fx.payment(order, buyer, { status: "pending" })).rejects.toThrow(
        /cancelled/,
      );
    });

    it("is refused once a payment exists or the file is released", async () => {
      const buyer = await fx.buyer();
      const pending = await newOrder(buyer);
      await fx.payment(pending, buyer, { status: "pending" });
      await expect(cancel(buyer, pending)).rejects.toMatchObject({ code: "DC409" });
      const released = await fx.paidOrder(buyer);
      await expect(cancel(buyer, released)).rejects.toMatchObject({ code: "DC409" });
    });
  });

  it("requires a requested screenshot before delivery", async () => {
    const ai = (await value(
      admin,
      "public.create_check_type('ai_only', 'AI only', '', '{ai_report}')",
    )) as string;
    const price = await setPrice(1440, 5000, ai);
    const buyer = await fx.buyer();
    const seller = await fx.seller();
    const order = await place(buyer, await verifiedUpload(buyer), { price, screenshot: true });
    await db.asService((c) =>
      c.query(
        `insert into public.payments
           (order_id, buyer_id, provider, provider_transaction_id, status, currency,
            expected_amount, expected_receiver, received_currency, received_amount,
            received_by, paid_at, verification_source, verified_at)
         values ($1, $2, 'fixture', $3, 'verified', 'KES', 50, 'fixture-receiver',
            'KES', 50, 'fixture-receiver', now(), 'provider_record', now())`,
        [order, buyer, `TX-${randomUUID()}`],
      ),
    );
    await fx.release(order);
    await fx.book(order, seller);
    await fx.report(order, seller, "ai_report");
    await expect(fx.deliver(order)).rejects.toThrow(/screenshot/);
    await fx.report(order, seller, "screenshot");
    await expect(fx.deliver(order)).resolves.toBeDefined();
  });

  it("is closed while there is no way to pay", async () => {
    const buyer = await fx.buyer();
    const upload = await verifiedUpload(buyer);
    await db.pool.query(
      "update public.payment_methods set retired_at = now() where retired_at is null",
    );
    await expect(place(buyer, upload)).rejects.toMatchObject({ code: "DC409" });
    await value(admin, "public.set_payment_method('USDT', 'Fixture wallet', 'receiver-u', '')");
  });

  it("lets the scanner record a result once", async () => {
    const order = await newOrder(await fx.buyer());
    const { id } = await row("select id from public.documents where order_id = $1", [order]);
    const scan = (status: string) =>
      db.asService((c) => c.query("select public.record_document_scan($1, $2)", [id, status]));
    await scan("failed");
    await scan("infected");
    await expect(scan("clean")).rejects.toMatchObject({ code: "DC409" });
  });
});
