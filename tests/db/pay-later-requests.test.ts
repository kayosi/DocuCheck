import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDeliveryKit, type DeliveryKit } from "./delivery-kit";

// Phase 10: asking for pay later from the site, and removing abandoned uploads.

describe("pay-later requests", () => {
  let kit: DeliveryKit;
  beforeAll(async () => {
    kit = await createDeliveryKit();
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  const repeatBuyer = async () => (await kit.openOrder()).buyer;
  const ask = (buyer: string) => kit.call(buyer, "buyer_request_pay_later") as Promise<string>;
  const state = async (buyer: string) =>
    (await kit.run(buyer, "select * from public.buyer_pay_later_request()"))[0]!;
  const queue = async () => await kit.run(kit.admin, "select * from public.admin_pay_later_requests()");

  it("is closed to a first-time buyer", async () => {
    const buyer = await kit.fx.buyer();
    expect((await state(buyer)).can_request).toBe(false);
    await expect(ask(buyer)).rejects.toMatchObject({ code: "DC409" });
  });

  it("lets a repeat buyer ask once, and shows the administrator the request", async () => {
    const buyer = await repeatBuyer();
    expect((await state(buyer)).can_request).toBe(true);
    const first = await ask(buyer);
    expect(await ask(buyer)).toBe(first);
    expect((await state(buyer)).is_open).toBe(true);
    const mine = (await queue()).filter((r) => r.buyer_id === buyer);
    expect(mine).toHaveLength(1);
    expect(Number(mine[0]!.paid_orders)).toBeGreaterThanOrEqual(1);
  });

  it("leaves the queue once approved, and the approval itself is unchanged", async () => {
    const buyer = await repeatBuyer();
    await ask(buyer);
    await kit.call(kit.admin, "admin_set_pay_later", buyer, "approve", null);
    expect((await queue()).filter((r) => r.buyer_id === buyer)).toEqual([]);
    expect((await state(buyer)).can_request).toBe(false);
  });

  it("can be declined with a reason the buyer sees, then waits 24 hours", async () => {
    const buyer = await repeatBuyer();
    await ask(buyer);
    await expect(kit.call(kit.admin, "admin_decline_pay_later_request", buyer, "no")).rejects.toMatchObject({ code: "DC422" });
    await kit.call(kit.admin, "admin_decline_pay_later_request", buyer, "Please pay your next order first");
    const s = await state(buyer);
    expect(s.can_request).toBe(false);
    expect(s.declined_note).toBe("Please pay your next order first");
    await expect(ask(buyer)).rejects.toMatchObject({ code: "DC409" });
    await expect(kit.call(kit.admin, "admin_decline_pay_later_request", buyer, "Again, no reason")).rejects.toMatchObject({ code: "DC404" });

    await kit.db.pool.query(
      "update public.pay_later_requests set decided_at = now() - interval '25 hours' where buyer_id = $1", [buyer],
    );
    expect((await state(buyer)).can_request).toBe(true);
    await ask(buyer);
  });

  it("is closed to a suspended buyer and to other roles", async () => {
    const buyer = await repeatBuyer();
    await kit.call(kit.admin, "admin_set_pay_later", buyer, "approve", null);
    await kit.call(kit.admin, "admin_set_pay_later", buyer, "revoke", "Testing");
    expect((await state(buyer)).can_request).toBe(true);
    await kit.db.pool.query("update public.pay_later_accounts set status = 'suspended' where buyer_id = $1", [buyer]);
    expect((await state(buyer)).can_request).toBe(false);
    const other = await repeatBuyer();
    await expect(kit.run(other, "select * from public.admin_pay_later_requests()")).rejects.toBeTruthy();
    await expect(kit.call(kit.admin, "buyer_request_pay_later")).rejects.toBeTruthy();
  });

  it("keeps requests append-only", async () => {
    const buyer = await repeatBuyer();
    await ask(buyer);
    await expect(kit.db.pool.query("delete from public.pay_later_requests")).rejects.toBeTruthy();
    await expect(kit.db.pool.query("truncate public.pay_later_requests")).rejects.toBeTruthy();
  });
});

describe("abandoned uploads", () => {
  let kit: DeliveryKit;
  beforeAll(async () => {
    kit = await createDeliveryKit();
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  const register = async (buyer: string) =>
    (await kit.run(buyer, "select * from public.register_upload('a.pdf', 'application/pdf', 100)"))[0]!;
  // created_at is protected, so the test lifts the guard for its own back-dating.
  const age = async (id: string, hours: number) => {
    await kit.db.pool.query("alter table public.document_uploads disable trigger document_uploads_protect");
    await kit.db.pool.query(
      "update public.document_uploads set created_at = now() - make_interval(hours => $2) where id = $1",
      [id, hours],
    );
    await kit.db.pool.query("alter table public.document_uploads enable trigger document_uploads_protect");
  };

  it("lists only unused uploads older than 24 hours, and never an upload used by an order", async () => {
    const buyer = await kit.fx.buyer();
    const fresh = await register(buyer);
    const old = await register(buyer);
    await age(old.upload_id, 25);
    await kit.openOrder();
    const rows = (await kit.db.pool.query("select * from public.abandoned_uploads_due(100)")).rows;
    const ids = rows.map((r) => r.upload_id);
    expect(ids).toContain(old.upload_id);
    expect(ids).not.toContain(fresh.upload_id);
    const used = (await kit.db.pool.query("select id from public.document_uploads where status = 'used'")).rows.map((r) => r.id);
    expect(used.length).toBeGreaterThan(0);
    for (const id of used) expect(ids).not.toContain(id);
  });

  it("is recorded once, marks the upload rejected and writes an audit entry", async () => {
    const buyer = await kit.fx.buyer();
    const up = await register(buyer);
    await age(up.upload_id, 30);
    await kit.service("record_upload_removed", up.upload_id);
    await kit.service("record_upload_removed", up.upload_id);
    const row = await kit.row("select status, files_removed_at, rejection_reason from public.document_uploads where id = $1", [up.upload_id]);
    expect(row.status).toBe("rejected");
    expect(row.files_removed_at).not.toBeNull();
    const audits = await kit.row(
      "select count(*)::int as n from public.audit_logs where action = 'upload.abandoned_removed' and entity_id = $1", [up.upload_id],
    );
    expect(audits.n).toBe(1);
    const again = (await kit.db.pool.query("select * from public.abandoned_uploads_due(100)")).rows.map((r) => r.upload_id);
    expect(again).not.toContain(up.upload_id);
  });

  it("cannot be run by a signed-in user", async () => {
    const buyer = await kit.fx.buyer();
    await expect(kit.run(buyer, "select * from public.abandoned_uploads_due(10)")).rejects.toBeTruthy();
    await expect(kit.call(buyer, "record_upload_removed", buyer)).rejects.toBeTruthy();
  });
});
