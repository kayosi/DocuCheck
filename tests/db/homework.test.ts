import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createPaymentKit, type PaymentKit } from "./payments-kit";

// Homework help. Only the owner and administrators see a request. A price is
// agreed by one side accepting the other's offer. A payment is reported by the
// buyer and confirmed by an administrator, once per transaction ID.

describe("homework help", () => {
  let kit: PaymentKit;
  beforeAll(async () => {
    kit = await createPaymentKit();
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  const due = () => new Date(Date.now() + 3 * 24 * 3600_000).toISOString();
  const create = (buyer: string, offer: number | null = null, upload: string | null = null, id = randomUUID()) =>
    kit.call(buyer, "buyer_create_homework", id, upload, "Essay on trade", due(), offer, "KES") as Promise<string>;
  const request = async (user: string, id: string) =>
    (await kit.run(user, "select * from public.homework_request($1)", [id]))[0] as
      | { status: string; agreed_cents: string | null; notes: string | null }
      | undefined;
  const txid = () => `BIN${randomUUID().replaceAll("-", "").slice(0, 12)}`;

  async function agreed(price = 150000) {
    const buyer = await kit.fx.buyer();
    const id = await create(buyer);
    await kit.call(kit.admin, "admin_homework_offer", id, price);
    await kit.call(buyer, "buyer_homework_accept", id);
    return { buyer, id };
  }

  it("is visible to its owner and administrators only", async () => {
    const buyer = await kit.fx.buyer();
    const stranger = await kit.fx.buyer();
    const id = await create(buyer);
    expect(await request(buyer, id)).toBeTruthy();
    expect(await request(kit.admin, id)).toBeTruthy();
    expect(await request(stranger, id)).toBeUndefined();
    await expect(kit.run(stranger, "select * from public.homework_thread($1)", [id])).resolves.toEqual([]);
    await expect(kit.call(stranger, "buyer_homework_send", id, "hi")).rejects.toMatchObject({ code: "DC404" });
    await expect(kit.run(buyer, "select * from public.admin_homework_list()")).rejects.toMatchObject({ code: "DC403" });
    // Checkers have no way in.
    const seller = await kit.fx.seller();
    await expect(request(seller, id)).rejects.toMatchObject({ code: "DC404" });
    await expect(kit.run(seller, "select * from public.homework_thread($1)", [id])).rejects.toBeTruthy();
    await expect(kit.run(seller, "select * from public.admin_homework_list()")).rejects.toMatchObject({ code: "DC403" });
    await expect(kit.call(seller, "buyer_homework_send", id, "hi")).rejects.toBeTruthy();
  });

  it("keeps the tables closed to direct reads", async () => {
    const buyer = await kit.fx.buyer();
    await create(buyer);
    await expect(kit.run(buyer, "select * from public.homework_requests")).rejects.toBeTruthy();
    await expect(kit.run(buyer, "select * from public.homework_messages")).rejects.toBeTruthy();
  });

  it("creates one request for the same form sent twice, and notifies administrators", async () => {
    const buyer = await kit.fx.buyer();
    const form = randomUUID();
    const a = await create(buyer, 120000, null, form);
    const b = await create(buyer, 120000, null, form);
    expect(b).toBe(a);
    const other = await kit.fx.buyer();
    await expect(create(other, null, null, form)).rejects.toMatchObject({ code: "DC409" });
    const n = await kit.rows(
      "select count(*)::int as n from public.notifications where kind = 'homework.new_request' and channel = 'in_app' and user_id = $1",
      [kit.admin],
    );
    expect(n[0].n).toBeGreaterThanOrEqual(1);
  });

  it("checks the form", async () => {
    const buyer = await kit.fx.buyer();
    const send = (due: string, offer: number | null, notes = "x", currency = "KES") =>
      kit.call(buyer, "buyer_create_homework", randomUUID(), null, notes, due, offer, currency);
    await expect(send(new Date(Date.now() - 1000).toISOString(), null)).rejects.toMatchObject({ code: "DC422" });
    await expect(send(due(), 5)).rejects.toMatchObject({ code: "DC422" });
    await expect(send(due(), null, " ")).rejects.toMatchObject({ code: "DC422" });
    await expect(send(due(), null, "x", "EUR")).rejects.toMatchObject({ code: "DC422" });
  });

  it("agrees a price when one side accepts the other's offer", async () => {
    const { id } = await agreed(150000);
    expect(String((await request(kit.admin, id))?.agreed_cents)).toBe("150000");
    expect((await request(kit.admin, id))?.status).toBe("agreed");
  });

  it("lets the administrator accept the client's own offer", async () => {
    const buyer = await kit.fx.buyer();
    const id = await create(buyer, 90000);
    await kit.call(kit.admin, "admin_homework_accept", id);
    expect(String((await request(buyer, id))?.agreed_cents)).toBe("90000");
  });

  it("does not let a side accept its own offer or accept before any offer", async () => {
    const buyer = await kit.fx.buyer();
    const id = await create(buyer);
    await expect(kit.call(buyer, "buyer_homework_accept", id)).rejects.toMatchObject({ code: "DC409" });
    await kit.call(kit.admin, "admin_homework_offer", id, 200000);
    await expect(kit.call(kit.admin, "admin_homework_accept", id)).rejects.toMatchObject({ code: "DC409" });
    await kit.call(buyer, "buyer_homework_offer", id, 100000);
    await kit.call(kit.admin, "admin_homework_offer", id, 150000);
    await kit.call(buyer, "buyer_homework_accept", id);
    expect(String((await request(buyer, id))?.agreed_cents)).toBe("150000");
  });

  it("takes payment only after a price is agreed, and only an administrator confirms it", async () => {
    const buyer = await kit.fx.buyer();
    const id = await create(buyer);
    await expect(kit.call(buyer, "buyer_homework_pay", id, "Binance Pay", txid(), "")).rejects.toMatchObject({ code: "DC409" });
    const ready = await agreed();
    const ref = txid();
    await kit.call(ready.buyer, "buyer_homework_pay", ready.id, "Binance Pay", ref, "paid");
    await expect(
      kit.call(ready.buyer, "admin_homework_confirm_payment", ready.id, "Binance Pay", ref),
    ).rejects.toMatchObject({ code: "DC403" });
    expect((await request(kit.admin, ready.id))?.status).toBe("agreed");
    await kit.call(kit.admin, "admin_homework_confirm_payment", ready.id, "Binance Pay", ref);
    expect((await request(kit.admin, ready.id))?.status).toBe("paid");
    const audit = await kit.rows(
      "select metadata from public.audit_logs where action = 'homework.payment_confirmed' and entity_id = $1",
      [ready.id],
    );
    expect(audit).toHaveLength(1);
    await expect(
      kit.call(kit.admin, "admin_homework_confirm_payment", ready.id, "Binance Pay", ref),
    ).rejects.toMatchObject({ code: "DC409" });
  });

  it("will not let one transaction ID confirm two requests", async () => {
    const ref = txid();
    const first = await agreed();
    await kit.call(kit.admin, "admin_homework_confirm_payment", first.id, "Binance Pay", ref);
    const second = await agreed();
    await expect(
      kit.call(second.buyer, "buyer_homework_pay", second.id, "Binance Pay", ref.toLowerCase(), ""),
    ).rejects.toMatchObject({ code: "DC409" });
    await expect(
      kit.call(kit.admin, "admin_homework_confirm_payment", second.id, "Binance Pay", ref.toUpperCase()),
    ).rejects.toMatchObject({ code: "DC409" });
  });

  it("lets either side close an unpaid request, but not a paid one", async () => {
    const buyer = await kit.fx.buyer();
    const id = await create(buyer);
    await kit.call(buyer, "buyer_homework_close", id);
    expect((await request(buyer, id))?.status).toBe("closed");
    await expect(kit.call(buyer, "buyer_homework_send", id, "hello?")).rejects.toMatchObject({ code: "DC409" });
    const paid = await agreed();
    await kit.call(kit.admin, "admin_homework_confirm_payment", paid.id, "Binance Pay", txid());
    await expect(kit.call(paid.buyer, "buyer_homework_close", paid.id)).rejects.toMatchObject({ code: "DC409" });
  });

  it("deletes an unpaid request after 30 quiet days and strips a paid one to its money facts", async () => {
    const buyer = await kit.fx.buyer();
    const unpaid = await create(buyer);
    const paid = await agreed();
    await kit.call(kit.admin, "admin_homework_confirm_payment", paid.id, "Binance Pay", txid());
    const fresh = await create(buyer);
    await kit.db.pool.query(
      "update public.homework_requests set last_activity_at = now() - interval '31 days' where id = any($1)",
      [[unpaid, paid.id]],
    );
    const due = (await kit.db.asService(
      async (c) => (await c.query("select * from public.homework_expired(50)")).rows,
    )) as { kind: string; id: string }[];
    const ids = due.map((d) => d.id);
    expect(ids).toEqual(expect.arrayContaining([unpaid, paid.id]));
    expect(ids).not.toContain(fresh);
    for (const d of due) await kit.service("record_homework_removed", d.kind, d.id);

    expect(await kit.rows("select 1 from public.homework_requests where id = $1", [unpaid])).toHaveLength(0);
    const kept = await kit.rows(
      "select notes, status, paid_reference, files_removed_at from public.homework_requests where id = $1",
      [paid.id],
    );
    expect(kept[0]).toMatchObject({ notes: null, status: "paid" });
    expect(kept[0].paid_reference).toBeTruthy();
    expect(kept[0].files_removed_at).toBeTruthy();
    expect(await kit.rows("select 1 from public.homework_messages where request_id = $1", [paid.id])).toHaveLength(0);
    expect(
      await kit.rows("select 1 from public.audit_logs where action = 'homework.payment_confirmed' and entity_id = $1", [paid.id]),
    ).toHaveLength(1);
    expect(await kit.rows("select 1 from public.homework_requests where id = $1", [fresh])).toHaveLength(1);
  });

  it("attaches only the buyer's own verified file, once", async () => {
    const buyer = await kit.fx.buyer();
    const other = await kit.fx.buyer();
    const upload = async (owner: string, status: string) =>
      (
        await kit.rows(
          `insert into public.homework_uploads
             (uploader_id, original_filename, mime_type, size_bytes, incoming_path, storage_path, sha256, scan_status, scanned_at, status)
           values ($1, 'a.pdf', 'application/pdf', 100, $2, $3, $4, 'clean', now(), $5::public.upload_status) returning id`,
          [owner, `incoming/${randomUUID()}`, `vault/${randomUUID()}`, "a".repeat(64), status],
        )
      )[0].id as string;
    await expect(create(buyer, null, await upload(other, "verified"))).rejects.toMatchObject({ code: "DC409" });
    await expect(create(buyer, null, await upload(buyer, "awaiting"))).rejects.toMatchObject({ code: "DC409" });
    const good = await upload(buyer, "verified");
    const id = await create(buyer, null, good);
    expect((await kit.run(kit.admin, "select * from public.admin_homework_file($1)", [id])).length).toBe(1);
    await expect(kit.run(buyer, "select * from public.admin_homework_file($1)", [id])).rejects.toMatchObject({ code: "DC403" });
    await expect(create(buyer, null, good)).rejects.toMatchObject({ code: "DC409" });
  });
});
