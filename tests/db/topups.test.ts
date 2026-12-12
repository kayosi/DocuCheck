import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createPaymentKit, type PaymentKit } from "./payments-kit";

// Phase 10: credit top-up requests. The buyer's claim never creates credit.
// Credit is worth what a real payment record is worth, once.

describe("credit top-up requests", () => {
  let kit: PaymentKit;
  beforeAll(async () => {
    kit = await createPaymentKit();
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  const ask = (buyer: string, txid: string, amount = "5", request = randomUUID()) =>
    kit.call(buyer, "buyer_request_topup", "USDT", amount, txid, "", request) as Promise<string>;
  const decide = (id: string) =>
    kit.call(kit.admin, "admin_fulfil_topup", id, "Matched the payment record") as Promise<number>;

  it("does not credit anything when a buyer asks", async () => {
    const buyer = await kit.fx.buyer();
    await ask(buyer, kit.newTxid(), "500");
    expect(await kit.credit(buyer)).toBe(0);
  });

  it("is idempotent for the same form and refuses a reused form for another ID", async () => {
    const buyer = await kit.fx.buyer();
    const request = randomUUID();
    const txid = kit.newTxid();
    const first = await ask(buyer, txid, "5", request);
    expect(await ask(buyer, txid, "5", request)).toBe(first);
    await expect(ask(buyer, kit.newTxid(), "5", request)).rejects.toMatchObject({ code: "DC409" });
  });

  it("refuses a transaction ID that is already waiting, in any letter case", async () => {
    const a = await kit.fx.buyer();
    const b = await kit.fx.buyer();
    const txid = kit.newTxid();
    await ask(a, txid);
    await expect(ask(b, txid.toLowerCase())).rejects.toMatchObject({ code: "DC409" });
    await expect(ask(b, txid.toUpperCase())).rejects.toMatchObject({ code: "DC409" });
  });

  it("limits a buyer to three waiting requests", async () => {
    const buyer = await kit.fx.buyer();
    for (let i = 0; i < 3; i++) await ask(buyer, kit.newTxid());
    await expect(ask(buyer, kit.newTxid())).rejects.toMatchObject({ code: "DC429" });
  });

  it("rejects malformed IDs and amounts", async () => {
    const buyer = await kit.fx.buyer();
    await expect(ask(buyer, "has space")).rejects.toMatchObject({ code: "DC422" });
    await expect(ask(buyer, kit.newTxid(), "0")).rejects.toMatchObject({ code: "DC422" });
    await expect(ask(buyer, kit.newTxid(), "-3")).rejects.toMatchObject({ code: "DC422" });
  });

  it("credits the value of the payment record, not the amount the buyer typed", async () => {
    const buyer = await kit.fx.buyer();
    const txid = kit.newTxid();
    const id = await ask(buyer, txid, "9999");
    await kit.providerRecord(txid, { amount: "1" });
    const value = Number(await decide(id));
    expect(value).toBeGreaterThan(0);
    expect(await kit.credit(buyer)).toBe(value);
    const status = await kit.row("select status from public.credit_topup_requests where id = $1", [id]);
    expect(status.status).toBe("credited");
    expect(await kit.ledgerCheck()).toEqual([]);
  });

  it("cannot be credited twice, and the money cannot be used again", async () => {
    const buyer = await kit.fx.buyer();
    const txid = kit.newTxid();
    const id = await ask(buyer, txid);
    await kit.providerRecord(txid);
    await decide(id);
    await expect(decide(id)).rejects.toMatchObject({ code: "DC409" });
    const other = await kit.fx.buyer();
    await expect(ask(other, txid)).rejects.toMatchObject({ code: "DC409" });
  });

  it("cannot be credited before a payment record exists", async () => {
    const buyer = await kit.fx.buyer();
    const id = await ask(buyer, kit.newTxid());
    await expect(decide(id)).rejects.toMatchObject({ code: "DC404" });
    expect(await kit.credit(buyer)).toBe(0);
  });

  it("records a receipt the administrator can see and credits it in one step", async () => {
    const buyer = await kit.fx.buyer();
    const id = await ask(buyer, kit.newTxid());
    const value = Number(
      await kit.call(kit.admin, "admin_fulfil_topup_with_receipt", id, "USDT", "2", "Receiver wallet", new Date(), "Seen in the account"),
    );
    expect(value).toBeGreaterThan(0);
    expect(await kit.credit(buyer)).toBe(value);
    expect(await kit.ledgerCheck()).toEqual([]);
  });

  it("frees the ID after a rejection so a typing mistake can be corrected", async () => {
    const buyer = await kit.fx.buyer();
    const txid = kit.newTxid();
    const id = await ask(buyer, txid);
    await expect(kit.call(kit.admin, "admin_reject_topup", id, "no")).rejects.toMatchObject({ code: "DC422" });
    await kit.call(kit.admin, "admin_reject_topup", id, "Amount does not match");
    await expect(decide(id)).rejects.toMatchObject({ code: "DC409" });
    await ask(buyer, txid);
    const mine = await kit.run(buyer, "select status, decision_note from public.buyer_topups() order by created_at");
    expect(mine.map((r) => r.status).sort()).toEqual(["pending", "rejected"]);
  });

  it("is invisible to other buyers and unusable by non-admins", async () => {
    const a = await kit.fx.buyer();
    const b = await kit.fx.buyer();
    const id = await ask(a, kit.newTxid());
    expect(await kit.run(b, "select * from public.buyer_topups()")).toEqual([]);
    await expect(kit.run(b, "select * from public.admin_topups('all')")).rejects.toBeTruthy();
    await expect(kit.call(b, "admin_fulfil_topup", id, "I want credit")).rejects.toBeTruthy();
  });

  it("is append-only: no deleting or truncating requests", async () => {
    const buyer = await kit.fx.buyer();
    const id = await ask(buyer, kit.newTxid());
    await expect(kit.db.pool.query("delete from public.credit_topup_requests where id = $1", [id])).rejects.toBeTruthy();
    await expect(kit.db.pool.query("truncate public.credit_topup_requests")).rejects.toBeTruthy();
    await expect(
      kit.db.pool.query("update public.credit_topup_requests set claimed_amount = 1 where id = $1", [id]),
    ).rejects.toBeTruthy();
  });
});

describe("top-up with no exchange rate", () => {
  let kit: PaymentKit;
  beforeAll(async () => {
    kit = await createPaymentKit();
    // The rates table is append-only, so the test lifts the guards to start with none.
    await kit.db.pool.query("alter table public.exchange_rates disable trigger all");
    await kit.db.pool.query("delete from public.exchange_rates");
    await kit.db.pool.query("alter table public.exchange_rates enable trigger all");
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  it("says to set the rate, not that the currency cannot be credited", async () => {
    const buyer = await kit.fx.buyer();
    const id = (await kit.call(buyer, "buyer_request_topup", "USDT", "5", kit.newTxid(), "", randomUUID())) as string;
    await expect(
      kit.call(kit.admin, "admin_fulfil_topup_with_receipt", id, "USDT", "2", "Receiver wallet", new Date(), "Seen in the account"),
    ).rejects.toMatchObject({ code: "DC422", message: expect.stringContaining("exchange rate") });
    expect(await kit.credit(buyer)).toBe(0);
  });

  it("still credits KES without a rate", async () => {
    const buyer = await kit.fx.buyer();
    const id = (await kit.call(buyer, "buyer_request_topup", "KES", "500", kit.newTxid(), "", randomUUID())) as string;
    const value = Number(
      await kit.call(kit.admin, "admin_fulfil_topup_with_receipt", id, "KES", "500", "M-Pesa till", new Date(), "Seen in the account"),
    );
    expect(value).toBe(50_000);
  });
});
