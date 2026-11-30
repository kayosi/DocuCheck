import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createPaymentKit, PRICE_CENTS, type PaymentKit } from "./payments-kit";

describe("website credit, refunds and the financial ledger", () => {
  let kit: PaymentKit;
  beforeAll(async () => {
    kit = await createPaymentKit();
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  async function funded() {
    const buyer = await kit.fx.buyer();
    const order = await kit.placeOrder(buyer);
    const { txid, paymentId } = await kit.submit(buyer, order);
    await kit.providerRecord(txid);
    await kit.verify(paymentId);
    return { buyer, order, paymentId };
  }

  /** Books, delivers and records the earning, as the later phases will. */
  async function deliver(order: string, seller: string, rate = 15000) {
    await kit.fx.book(order, seller);
    for (const kind of ["ai_report", "similarity_report", "screenshot"]) {
      await kit.fx.report(order, seller, kind);
    }
    await kit.fx.deliver(order);
    const { id } = (await kit.db.asService(async (c) => {
      const { rows } = await c.query(
        `insert into public.seller_earnings (seller_id, order_id, amount_kes_cents)
         values ($1, $2, $3) returning id`,
        [seller, order, rate],
      );
      return rows[0];
    })) as { id: string };
    return id;
  }

  describe("spending credit", () => {
    it("releases a fully covered order without any payment", async () => {
      const buyer = await kit.fx.buyer();
      await kit.grant(buyer, 50000);
      const order = await kit.placeOrder(buyer);
      await expect(kit.call(buyer, "apply_credit", order, PRICE_CENTS)).resolves.toBe("released");
      expect(await kit.orderState(order)).toMatchObject({
        status: "available",
        access_basis: "website_credit",
        credit: PRICE_CENTS,
      });
      expect(await kit.credit(buyer)).toBe(20000);
      expect(await kit.orderBooks(order)).toEqual({
        buyer_credit: PRICE_CENTS,
        order_funds: -PRICE_CENTS,
      });
    });

    it("takes only what the buyer was shown", async () => {
      const buyer = await kit.fx.buyer();
      const order = await kit.placeOrder(buyer);
      await expect(kit.call(buyer, "apply_credit", order, 100)).rejects.toMatchObject({
        code: "DC409",
      });
      await kit.grant(buyer, 1000);
      await expect(kit.call(buyer, "apply_credit", order, 999)).rejects.toMatchObject({
        code: "DC409",
      });
      await expect(kit.call(buyer, "apply_credit", order, 1000)).resolves.toBe("applied");
      expect(await kit.request(order, "KES")).toMatchObject({ settles: 29000 });
    });

    it("waits for a pending payment, and is limited to the order's owner", async () => {
      const buyer = await kit.fx.buyer();
      await kit.grant(buyer, 1000);
      const order = await kit.placeOrder(buyer);
      await kit.submit(buyer, order);
      await expect(kit.call(buyer, "apply_credit", order, 1000)).rejects.toMatchObject({
        code: "DC409",
      });
      await expect(
        kit.call(await kit.fx.buyer(), "apply_credit", order, 1000),
      ).rejects.toMatchObject({ code: "DC404" });
    });

    it("comes back when the buyer cancels", async () => {
      const buyer = await kit.fx.buyer();
      await kit.grant(buyer, 1000);
      const order = await kit.placeOrder(buyer);
      await kit.call(buyer, "apply_credit", order, 1000);
      await kit.call(buyer, "cancel_order", order);
      await kit.call(buyer, "cancel_order", order);
      expect(await kit.credit(buyer)).toBe(1000);
      expect(await kit.orderState(order)).toMatchObject({ status: "cancelled", voided: true });
      expect(await kit.orderBooks(order)).toEqual({});
      expect(await kit.request(order)).toBeUndefined();
    });
  });

  describe("cancelling a paid order", () => {
    it("returns the full price as credit", async () => {
      const { buyer, order } = await funded();
      await expect(kit.call(buyer, "cancel_order", order)).rejects.toMatchObject({
        code: "DC409",
      });
      await expect(
        kit.call(kit.admin, "admin_cancel_order", order, "No checker was available"),
      ).resolves.toBe(String(PRICE_CENTS));
      await expect(
        kit.call(kit.admin, "admin_cancel_order", order, "Cancel it again"),
      ).rejects.toMatchObject({ code: "DC409" });
      expect(await kit.credit(buyer)).toBe(PRICE_CENTS);
      expect(await kit.orderBooks(order)).toEqual({
        cash: PRICE_CENTS,
        buyer_credit: -PRICE_CENTS,
      });
    });

    it("releases a booked checker", async () => {
      const { order } = await funded();
      await kit.fx.book(order, await kit.fx.seller());
      await kit.call(kit.admin, "admin_cancel_order", order, "Cancelled for the buyer");
      expect(
        await kit.row(
          "select release_reason from public.order_assignments where order_id = $1",
          [order],
        ),
      ).toEqual({ release_reason: "order_cancelled" });
    });

    it("waits until a pending payment is decided", async () => {
      const buyer = await kit.fx.buyer();
      const order = await kit.placeOrder(buyer);
      await kit.submit(buyer, order);
      await expect(
        kit.call(kit.admin, "admin_cancel_order", order, "Cancel this order"),
      ).rejects.toMatchObject({ code: "DC409" });
    });
  });

  describe("administrator credit and cash refunds", () => {
    it("records an adjustment once per form", async () => {
      const buyer = await kit.fx.buyer();
      const form = randomUUID();
      const adjust = (amount: number) =>
        kit.call(kit.admin, "admin_adjust_credit", buyer, amount, "Goodwill credit", form);
      await adjust(5000);
      await adjust(5000);
      await expect(adjust(6000)).rejects.toMatchObject({ code: "DC409" });
      expect(await kit.credit(buyer)).toBe(5000);
      await expect(
        kit.call(kit.admin, "admin_adjust_credit", buyer, -5001, "Too much", randomUUID()),
      ).rejects.toMatchObject({ code: "DC409" });
      await expect(
        kit.call(kit.admin, "admin_adjust_credit", await kit.fx.seller(), 1, "Wrong role", randomUUID()),
      ).rejects.toMatchObject({ code: "DC422" });
    });

    it("records a cash refund against the buyer's credit", async () => {
      const buyer = await kit.fx.buyer();
      await kit.grant(buyer, 10000);
      const refund = (cents: number, reference: string, form = randomUUID()) =>
        kit.call(
          kit.admin,
          "admin_record_cash_refund",
          buyer,
          cents,
          "mpesa",
          reference,
          "Refund requested by buyer",
          form,
        );
      await expect(refund(10001, "REF-A")).rejects.toMatchObject({ code: "DC409" });
      const form = randomUUID();
      await refund(4000, "REF-A", form);
      await refund(4000, "REF-A", form);
      await expect(refund(1000, "ref-a")).rejects.toMatchObject({ code: "DC409" });
      expect(await kit.credit(buyer)).toBe(6000);
      expect(await kit.buyerBooks(buyer)).toEqual({
        cash: -4000,
        credit_adjustments: 10000,
        buyer_credit: -6000,
      });
    });

    it("finds buyers by name or email, for the administrator only", async () => {
      const buyer = await kit.fx.buyer("findable_100%");
      const find = (user: string, term: string) =>
        kit.run(user, "select * from public.admin_find_buyers($1)", [term]);
      expect(await find(kit.admin, "findable_100%")).toEqual([
        expect.objectContaining({ buyer_id: buyer, balance_kes_cents: "0" }),
      ]);
      expect(await find(kit.admin, "findable%100")).toEqual([]);
      // Without a search, only buyers who have had credit.
      expect((await find(kit.admin, "")).map((r) => r.buyer_id)).not.toContain(buyer);
      await kit.grant(buyer, 700);
      expect((await find(kit.admin, "")).map((r) => r.buyer_id)).toContain(buyer);
      await expect(find(buyer, "")).rejects.toMatchObject({ code: "DC403" });
    });

    it("shows buyers their own entries and nobody else's", async () => {
      const buyer = await kit.fx.buyer();
      await kit.grant(buyer, 100);
      const seen = (user: string) =>
        kit
          .run(user, "select 1 from public.credit_ledger where buyer_id = $1", [buyer])
          .then((r) => r.length);
      expect(await seen(buyer)).toBe(1);
      expect(await seen(await kit.fx.buyer())).toBe(0);
      expect(await seen(await kit.fx.seller())).toBe(0);
    });
  });

  describe("notes on credit entries", () => {
    it("can be read by the administrator and nobody else", async () => {
      const buyer = await kit.fx.buyer();
      await kit.run(
        kit.admin,
        "select public.admin_adjust_credit($1, 100, 'Private fixture note', gen_random_uuid())",
        [buyer],
      );
      for (const user of [buyer, kit.admin]) {
        await expect(
          kit.run(user, "select note from public.credit_ledger where buyer_id = $1", [buyer]),
        ).rejects.toMatchObject({ code: "42501" });
        await expect(
          kit.run(user, "select * from public.credit_ledger where buyer_id = $1", [buyer]),
        ).rejects.toMatchObject({ code: "42501" });
      }
      const notes = (user: string) =>
        kit.run(user, "select note from public.admin_credit_notes($1)", [buyer]);
      expect(await notes(kit.admin)).toEqual([{ note: "Private fixture note" }]);
      await expect(notes(buyer)).rejects.toMatchObject({ code: "DC403" });
    });
  });

  describe("sales, earnings and payouts", () => {
    it("records the sale, the checker's cost and the payout", async () => {
      const { order } = await funded();
      const seller = await kit.fx.seller();
      await deliver(order, seller);
      expect(await kit.orderBooks(order)).toEqual({
        cash: PRICE_CENTS,
        sales: -PRICE_CENTS,
        seller_cost: 15000,
        seller_payable: -15000,
      });
      const sellerBooks = () => kit.books("j.seller_id = $1", [seller]);
      await kit.db.asService((c) =>
        c.query(
          `insert into public.seller_payouts
             (seller_id, amount_kes_cents, method, external_reference, paid_at, recorded_by)
           values ($1, 15000, 'mpesa', $2, now(), $3)`,
          [seller, randomUUID(), kit.admin],
        ),
      );
      expect(await sellerBooks()).toEqual({ seller_cost: 15000, cash: -15000 });
    });

    it("reverses the cost of a voided earning", async () => {
      const { order } = await funded();
      const earning = await deliver(order, await kit.fx.seller());
      await kit.db.asService((c) =>
        c.query("update public.seller_earnings set status = 'voided' where id = $1", [earning]),
      );
      expect(await kit.orderBooks(order)).toEqual({
        cash: PRICE_CENTS,
        sales: -PRICE_CENTS,
      });
    });

    it("reverses the sale when a delivered order is cancelled", async () => {
      const { buyer, order } = await funded();
      await deliver(order, await kit.fx.seller());
      await kit.call(kit.admin, "admin_cancel_order", order, "Report was not acceptable");
      expect(await kit.credit(buyer)).toBe(PRICE_CENTS);
      // The checker's earning stands until a claim decides otherwise.
      expect(await kit.orderBooks(order)).toEqual({
        cash: PRICE_CENTS,
        buyer_credit: -PRICE_CENTS,
        seller_cost: 15000,
        seller_payable: -15000,
      });
    });

    /** Released on approval, with nothing paid. The controls come in a later phase. */
    async function payLater() {
      const buyer = await kit.fx.buyer();
      const order = await kit.placeOrder(buyer);
      await kit.db.pool.query(
        "insert into public.pay_later_accounts (buyer_id, approved_by) values ($1, $2)",
        [buyer, kit.admin],
      );
      await kit.fx.release(order, "pay_later");
      return { buyer, order };
    }

    it("tracks what a pay-later buyer owes and clears it when paid", async () => {
      const { buyer, order } = await payLater();
      await deliver(order, await kit.fx.seller());
      expect(await kit.orderBooks(order)).toMatchObject({
        buyer_receivable: PRICE_CENTS,
        sales: -PRICE_CENTS,
        seller_payable: -15000,
      });
      const { txid, paymentId } = await kit.submit(buyer, order);
      await kit.providerRecord(txid);
      await expect(kit.verify(paymentId)).resolves.toBe("settled");
      const books = await kit.orderBooks(order);
      expect(books.buyer_receivable).toBeUndefined();
      expect(books.order_funds).toBeUndefined();
      expect(books.cash).toBe(PRICE_CENTS);
      expect(await kit.orderState(order)).toMatchObject({ status: "delivered", settled: true });
    });

    it("removes the debt of a cancelled pay-later order", async () => {
      const { buyer, order } = await payLater();
      await deliver(order, await kit.fx.seller());
      await kit.call(kit.admin, "admin_cancel_order", order, "Pay later order cancelled");
      expect(await kit.credit(buyer)).toBe(0);
      expect(await kit.orderBooks(order)).toEqual({
        seller_cost: 15000,
        seller_payable: -15000,
      });
    });

    it("returns only the credit part of a cancelled, unpaid pay-later order", async () => {
      const { buyer, order } = await payLater();
      await kit.grant(buyer, 10000);
      await kit.call(buyer, "apply_credit", order, 10000);
      await deliver(order, await kit.fx.seller());
      await kit.call(kit.admin, "admin_cancel_order", order, "Pay later order cancelled");
      expect(await kit.credit(buyer)).toBe(10000);
      expect(await kit.orderBooks(order)).toEqual({
        seller_cost: 15000,
        seller_payable: -15000,
      });
    });

    it("keeps every entry balanced and in step with its source", async () => {
      expect(await kit.ledgerCheck()).toEqual([]);
      const { total } = await kit.row(
        "select sum(balance_kes_cents)::int as total from public.ledger_balances",
      );
      expect(total).toBe(0);
    });
  });

  describe("protection", () => {
    it("cannot be changed or removed, even by the database owner's statements", async () => {
      await funded();
      for (const sql of [
        "update public.ledger_lines set amount_kes_cents = 1",
        "delete from public.ledger_lines",
        "update public.ledger_journal set order_id = null",
        "delete from public.ledger_journal",
        "truncate public.ledger_journal, public.ledger_lines",
        "delete from public.credit_ledger",
        "delete from public.provider_transaction_uses",
      ]) {
        await expect(kit.db.pool.query(sql), sql).rejects.toThrow(/not permitted/);
      }
    });

    it("rejects an unbalanced entry and additions to a posted one", async () => {
      const unbalanced = kit.db.pool.query(
        `with entry as (
           insert into public.ledger_journal (event, source_table, source_id, idempotency_key)
           values ('credit_adjusted', 'x', 'x', $1) returning id)
         insert into public.ledger_lines (journal_id, account, amount_kes_cents)
         select id, 'cash', 100 from entry`,
        [randomUUID()],
      );
      await expect(unbalanced).rejects.toThrow(/does not balance/);
      await expect(
        kit.db.pool.query(
          `insert into public.ledger_lines (journal_id, account, amount_kes_cents)
           select id, a, b from public.ledger_journal,
             (values ('cash'::public.ledger_account, 5), ('sales', -5)) as v (a, b)
           where idempotency_key like 'payment:%' limit 2`,
        ),
      ).rejects.toThrow(/posted journal entry/);
    });

    it("cannot be written by the application, and is read only by the administrator", async () => {
      const { buyer } = await funded();
      await expect(
        kit.db.asService((c) =>
          c.query(
            `insert into public.ledger_journal (event, source_table, source_id, idempotency_key)
             values ('credit_adjusted', 'x', 'x', 'forged-entry')`,
          ),
        ),
      ).rejects.toThrow(/permission denied/);
      for (const user of [buyer, await kit.fx.seller()]) {
        for (const table of ["ledger_journal", "ledger_lines", "ledger_balances"]) {
          expect(await kit.run(user, `select * from public.${table}`), table).toEqual([]);
        }
        await expect(
          kit.run(user, "select * from public.admin_ledger_check()"),
        ).rejects.toMatchObject({ code: "DC403" });
      }
      expect(
        (await kit.run(kit.admin, "select * from public.ledger_balances")).length,
      ).toBeGreaterThan(0);
    });

    it("audits payment and credit events", async () => {
      const { paymentId } = await funded();
      const actions = await kit.rows(
        "select action from public.audit_logs where entity_id = $1 order by id",
        [paymentId],
      );
      expect(actions.map((a) => a.action)).toEqual(["payments.insert", "payments.update"]);
    });
  });
});
