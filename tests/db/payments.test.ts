import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { BINANCE_ID, createPaymentKit, PAYBILL, PRICE_CENTS, type PaymentKit } from "./payments-kit";

describe("payment verification", () => {
  let kit: PaymentKit;
  beforeAll(async () => {
    kit = await createPaymentKit();
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  /** A new buyer with one order and a submitted USDT payment. */
  async function pending() {
    const buyer = await kit.fx.buyer();
    const order = await kit.placeOrder(buyer);
    const payment = await kit.submit(buyer, order);
    return { buyer, order, ...payment };
  }
  const locked = { status: "awaiting_payment", access_basis: null, settled: false };

  describe("payment instructions", () => {
    it("records the amount and account for each way to pay", async () => {
      const order = await kit.placeOrder(await kit.fx.buyer());
      expect(await kit.request(order, "USDT")).toMatchObject({
        amount: "2.320000",
        settles: PRICE_CENTS,
        receiver: BINANCE_ID,
      });
      expect(await kit.request(order, "KES")).toMatchObject({
        amount: "300.000000",
        receiver: PAYBILL,
      });
    });

    it("moves unpaid orders to a new account and keeps what was shown before", async () => {
      const buyer = await kit.fx.buyer();
      const order = await kit.placeOrder(buyer);
      const before = (await kit.request(order, "KES"))!;
      await kit.call(kit.admin, "set_payment_method", "KES", "M-Pesa", "NEW-PAYBILL", "");
      expect((await kit.request(order, "KES"))!.receiver).toBe("NEW-PAYBILL");
      const old = await kit.row(
        "select receiver, superseded_at from public.payment_requests where id = $1",
        [before.id],
      );
      expect(old).toMatchObject({ receiver: PAYBILL });
      expect(old.superseded_at).not.toBeNull();
      // Someone who already paid the old account can still report it.
      await expect(kit.call(buyer, "submit_payment", before.id, kit.newTxid())).resolves.toBe(
        "submitted",
      );
      await kit.setMethods();
    });

    it("accepts Binance Pay only for USDT and a numeric Binance ID", async () => {
      for (const [currency, receiver] of [
        ["KES", BINANCE_ID],
        ["USDT", "someone@example.com"],
      ]) {
        await expect(
          kit.call(
            kit.admin,
            "set_payment_method",
            currency,
            "Binance",
            receiver,
            "",
            "binance_pay",
          ),
        ).rejects.toMatchObject({ code: "DC422" });
      }
    });

    it("are visible only to their buyer and the administrator", async () => {
      const buyer = await kit.fx.buyer();
      const order = await kit.placeOrder(buyer);
      const count = (user: string) =>
        kit
          .run(user, "select 1 from public.payment_requests where order_id = $1", [order])
          .then((r) => r.length);
      expect(await count(buyer)).toBe(2);
      expect(await count(kit.admin)).toBe(2);
      expect(await count(await kit.fx.buyer())).toBe(0);
      expect(await count(await kit.fx.seller())).toBe(0);
    });
  });

  describe("submitting", () => {
    it("opens a pending payment that unlocks nothing", async () => {
      const { order, result, paymentId } = await pending();
      expect(result).toBe("submitted");
      expect(await kit.paymentState(paymentId)).toMatchObject({ status: "pending" });
      expect(await kit.orderState(order)).toMatchObject(locked);
    });

    it("is harmless to repeat, and allows one payment at a time", async () => {
      const { buyer, order, txid } = await pending();
      await expect(kit.submit(buyer, order, txid.toLowerCase())).resolves.toMatchObject({
        result: "submitted",
      });
      await expect(kit.submit(buyer, order)).rejects.toMatchObject({ code: "DC409" });
      expect(
        await kit.rows("select 1 from public.payments where order_id = $1", [order]),
      ).toHaveLength(1);
    });

    it("rejects a transaction id used elsewhere, in any case, and records the attempt", async () => {
      const first = await pending();
      const thief = await kit.fx.buyer();
      const order = await kit.placeOrder(thief);
      const attempt = await kit.submit(thief, order, first.txid.toUpperCase());
      expect(attempt.result).toBe("duplicate");
      expect(
        await kit.rows("select 1 from public.payments where order_id = $1", [order]),
      ).toHaveLength(0);
      expect(
        await kit.row(
          "select actor_id from public.audit_logs where action = 'payment.duplicate_attempt' and entity_id = $1",
          [order],
        ),
      ).toEqual({ actor_id: thief });
    });

    it("rejects a verified transaction id", async () => {
      const first = await pending();
      await kit.providerRecord(first.txid);
      await kit.verify(first.paymentId);
      const buyer = await kit.fx.buyer();
      const order = await kit.placeOrder(buyer);
      await expect(kit.submit(buyer, order, first.txid)).resolves.toMatchObject({
        result: "duplicate",
      });
    });

    it("rejects another buyer, other roles and malformed ids", async () => {
      const buyer = await kit.fx.buyer();
      const order = await kit.placeOrder(buyer);
      const { id } = (await kit.request(order))!;
      await expect(
        kit.call(await kit.fx.buyer(), "submit_payment", id, "ABC12345"),
      ).rejects.toMatchObject({ code: "DC404" });
      for (const user of [await kit.fx.seller(), kit.admin]) {
        await expect(kit.call(user, "submit_payment", id, "ABC12345")).rejects.toMatchObject({
          code: "DC403",
        });
      }
      for (const txid of ["abc", "has space 1", "drop;table", ""]) {
        await expect(kit.call(buyer, "submit_payment", id, txid)).rejects.toMatchObject({
          code: "DC422",
        });
      }
    });

    it("limits how many ids one buyer can try", async () => {
      const taken = await pending();
      const buyer = await kit.fx.buyer();
      const order = await kit.placeOrder(buyer);
      for (let i = 0; i < 4; i += 1) {
        const { paymentId } = await kit.submit(buyer, order);
        await kit.call(buyer, "withdraw_payment", paymentId);
        await kit.submit(buyer, order, taken.txid);
      }
      await expect(kit.submit(buyer, order)).rejects.toMatchObject({ code: "DC429" });
    });

    it("lets the buyer withdraw only their own pending payment", async () => {
      const { buyer, order, paymentId } = await pending();
      await expect(
        kit.call(await kit.fx.buyer(), "withdraw_payment", paymentId),
      ).rejects.toMatchObject({ code: "DC404" });
      await kit.call(buyer, "withdraw_payment", paymentId);
      await expect(kit.call(buyer, "withdraw_payment", paymentId)).rejects.toMatchObject({
        code: "DC409",
      });
      await expect(kit.submit(buyer, order)).resolves.toMatchObject({ result: "submitted" });
    });
  });

  describe("screenshots", () => {
    async function evidence(buyer: string, order: string) {
      const [upload] = await kit.run(
        buyer,
        "select * from public.register_evidence_upload($1, 'image/png', 5000)",
        [order],
      );
      await kit.service(
        "record_evidence_inspection",
        upload!.upload_id,
        true,
        "b".repeat(64),
        `vault/${randomUUID()}`,
      );
      return upload!.upload_id as string;
    }

    it("are attached to the payment and verify nothing", async () => {
      const buyer = await kit.fx.buyer();
      const order = await kit.placeOrder(buyer);
      const upload = await evidence(buyer, order);
      const { id } = (await kit.request(order))!;
      await kit.call(buyer, "submit_payment", id, kit.newTxid(), upload);
      const payment = await kit.row(
        "select id, evidence_storage_path from public.payments where order_id = $1",
        [order],
      );
      expect(payment.evidence_storage_path).toMatch(/^vault\//);
      expect(await kit.verify(payment.id)).toBe("not_found");
      expect(await kit.orderState(order)).toMatchObject(locked);
      // Even the application server cannot verify on the strength of a file.
      await expect(
        kit.db.asService((c) =>
          c.query(
            `update public.payments set status = 'verified', received_currency = currency,
               received_amount = expected_amount, received_by = expected_receiver,
               paid_at = now(), verification_source = 'provider_record', verified_at = now()
             where id = $1`,
            [payment.id],
          ),
        ),
      ).rejects.toThrow(/trusted payment record/);
    });

    it("cannot be borrowed from another buyer or order", async () => {
      const owner = await kit.fx.buyer();
      const upload = await evidence(owner, await kit.placeOrder(owner));
      const buyer = await kit.fx.buyer();
      const order = await kit.placeOrder(buyer);
      const { id } = (await kit.request(order))!;
      await expect(
        kit.call(buyer, "submit_payment", id, kit.newTxid(), upload),
      ).rejects.toMatchObject({ code: "DC409" });
      await expect(
        kit.run(buyer, "select * from public.register_evidence_upload($1, 'image/png', 5)", [
          await kit.placeOrder(owner),
        ]),
      ).rejects.toMatchObject({ code: "DC409" });
    });

    it("must be an image or PDF of at most 10 MB", async () => {
      const buyer = await kit.fx.buyer();
      const order = await kit.placeOrder(buyer);
      for (const [type, size] of [
        ["text/html", 100],
        ["image/png", 10485761],
      ]) {
        await expect(
          kit.run(buyer, "select * from public.register_evidence_upload($1, $2, $3)", [
            order,
            type,
            size,
          ]),
        ).rejects.toMatchObject({ code: "DC422" });
      }
    });
  });

  describe("automatic verification", () => {
    it("releases the order when every detail matches", async () => {
      const { order, txid, paymentId } = await pending();
      await kit.providerRecord(txid.toUpperCase());
      expect(await kit.verify(paymentId)).toBe("released");
      expect(await kit.orderState(order)).toMatchObject({
        status: "available",
        access_basis: "verified_payment",
        settled: true,
      });
      expect(await kit.request(order)).toBeUndefined();
    });

    it("waits while no record exists", async () => {
      const { order, paymentId } = await pending();
      expect(await kit.verify(paymentId)).toBe("not_found");
      expect(await kit.paymentState(paymentId)).toMatchObject({ status: "pending" });
      expect(await kit.orderState(order)).toMatchObject(locked);
    });

    it.each([
      ["a smaller amount", { amount: "2.31" }, "amount"],
      ["a larger amount", { amount: "2.33" }, "amount"],
      ["a difference in the eighth decimal", { amount: "2.32000001" }, "amount"],
      ["the wrong receiver", { receiver: "987654321" }, "receiving account"],
      ["the wrong currency", { currency: "BUSD" }, "currency"],
      ["money paid before the order existed", { paidAt: new Date(Date.now() - 3600e3) }, "payment time"],
    ])("does not unlock the order for %s", async (_name, overrides, field) => {
      const { order, txid, paymentId } = await pending();
      await kit.providerRecord(txid, overrides);
      expect(await kit.verify(paymentId)).toBe("mismatch");
      expect(await kit.paymentState(paymentId)).toEqual({
        status: "mismatch",
        failure_reason: `Does not match what was requested: ${field}`,
      });
      expect(await kit.orderState(order)).toMatchObject(locked);
      expect(await kit.orderBooks(order)).toEqual({});
    });

    it("keeps another person's payment details out of the buyer's reach", async () => {
      const { buyer, txid, paymentId } = await pending();
      await kit.providerRecord(txid, { amount: "999.99" });
      await kit.verify(paymentId);
      const [mine] = await kit.run(buyer, "select * from public.payments where id = $1", [
        paymentId,
      ]);
      expect(JSON.stringify(mine)).not.toContain("999.99");
      expect(await kit.run(buyer, "select * from public.provider_transactions")).toEqual([]);
      expect(await kit.run(buyer, "select * from public.unused_payment_records")).toEqual([]);
    });

    it("never uses a record an administrator typed in", async () => {
      const { txid, paymentId } = await pending();
      await kit.db.pool.query(
        `insert into public.provider_transactions
           (provider, transaction_id, currency, amount, receiver, paid_at, source, recorded_by)
         values ('manual', $1, 'USDT', 2.32, $2, now(), 'admin_manual', $3)`,
        [txid, BINANCE_ID, kit.admin],
      );
      expect(await kit.verify(paymentId)).toBe("not_found");
    });

    it("keeps the first record when a transaction is fetched twice", async () => {
      const txid = kit.newTxid();
      const first = await kit.providerRecord(txid);
      const second = await kit.providerRecord(txid.toLowerCase(), { amount: "50.00" });
      expect(second).toBe(first);
      await expect(
        kit.db.pool.query("update public.provider_transactions set amount = 50"),
      ).rejects.toThrow(/not permitted/);
    });

    it("is not available to signed-in users", async () => {
      const { buyer, paymentId } = await pending();
      for (const user of [buyer, kit.admin]) {
        await expect(kit.call(user, "verify_pending_payment", paymentId)).rejects.toThrow(
          /permission denied/,
        );
      }
      await expect(
        kit.call(buyer, "record_provider_transaction", "binance_pay", "X1234", "USDT", 1, "123", new Date()),
      ).rejects.toThrow(/permission denied/);
    });

    it("credits the buyer when the deadline passed before confirmation", async () => {
      const { buyer, order, txid, paymentId } = await pending();
      await kit.db.pool.query("alter table public.orders disable trigger orders_protect_requirements");
      await kit.db.pool.query(
        `update public.orders set created_at = created_at,
           buyer_deadline_at = created_at + interval '1 millisecond' where id = $1`,
        [order],
      );
      await kit.db.pool.query("alter table public.orders enable trigger orders_protect_requirements");
      await kit.providerRecord(txid);
      expect(await kit.verify(paymentId)).toBe("cancelled_late");
      expect(await kit.orderState(order)).toMatchObject({
        status: "cancelled",
        access_basis: null,
        voided: true,
      });
      expect(await kit.credit(buyer)).toBe(PRICE_CENTS);
      expect(await kit.orderBooks(order)).toEqual({
        cash: PRICE_CENTS,
        buyer_credit: -PRICE_CENTS,
      });
      expect(await kit.ledgerCheck()).toEqual([]);
    });
  });

  describe("administrator review", () => {
    const confirm = (
      paymentId: string,
      options: { amount?: string; receiver?: string; mismatch?: boolean; paidAt?: Date } = {},
      user = kit.admin,
    ) =>
      kit.call(
        user,
        "admin_confirm_payment",
        paymentId,
        "USDT",
        options.amount ?? "2.32",
        options.receiver ?? BINANCE_ID,
        options.paidAt ?? new Date(),
        options.mismatch ?? false,
      );

    it("releases the order from details read in the receiving account", async () => {
      const { order, paymentId } = await pending();
      expect(await confirm(paymentId)).toBe("released");
      expect(await kit.orderState(order)).toMatchObject({ status: "available" });
      expect(
        await kit.row(
          "select verification_source, verified_by from public.payments where id = $1",
          [paymentId],
        ),
      ).toEqual({ verification_source: "admin_manual", verified_by: kit.admin });
      await expect(confirm(paymentId)).rejects.toMatchObject({ code: "DC409" });
    });

    it("saves nothing when the entered details differ", async () => {
      const { order, paymentId, txid } = await pending();
      await expect(confirm(paymentId, { amount: "2.00" })).rejects.toMatchObject({
        code: "DC422",
        message: expect.stringContaining("amount"),
      });
      await expect(confirm(paymentId, { receiver: "someone-else" })).rejects.toMatchObject({
        code: "DC422",
      });
      await expect(
        kit.call(kit.admin, "admin_confirm_payment", paymentId),
      ).rejects.toMatchObject({ code: "DC422" });
      expect(
        await kit.rows("select 1 from public.provider_transactions where transaction_id = $1", [
          txid,
        ]),
      ).toEqual([]);
      expect(await kit.orderState(order)).toMatchObject(locked);
    });

    it("records a mismatch only on request, and still unlocks nothing", async () => {
      const { order, paymentId } = await pending();
      expect(await confirm(paymentId, { amount: "2.00", mismatch: true })).toBe("mismatch");
      expect(await kit.orderState(order)).toMatchObject(locked);
    });

    it("cannot override the provider's own record", async () => {
      const { order, paymentId, txid } = await pending();
      await kit.providerRecord(txid, { amount: "1.00" });
      await expect(confirm(paymentId)).rejects.toMatchObject({ code: "DC409" });
      await expect(
        kit.call(kit.admin, "admin_confirm_payment", paymentId),
      ).rejects.toMatchObject({ code: "DC422" });
      expect(await kit.orderState(order)).toMatchObject(locked);
    });

    it("can confirm against the provider's record without retyping it", async () => {
      const { paymentId, txid } = await pending();
      await kit.providerRecord(txid);
      await expect(kit.call(kit.admin, "admin_confirm_payment", paymentId)).resolves.toBe(
        "released",
      );
      expect(
        await kit.row("select verification_source from public.payments where id = $1", [paymentId]),
      ).toEqual({ verification_source: "provider_record" });
    });

    it("can reject a payment with a reason the buyer sees", async () => {
      const { buyer, order, paymentId } = await pending();
      await expect(
        kit.call(kit.admin, "admin_reject_payment", paymentId, "no"),
      ).rejects.toMatchObject({ code: "DC422" });
      await kit.call(kit.admin, "admin_reject_payment", paymentId, "No such payment arrived");
      expect(await kit.paymentState(paymentId)).toEqual({
        status: "rejected",
        failure_reason: "No such payment arrived",
      });
      await expect(kit.submit(buyer, order)).resolves.toMatchObject({ result: "submitted" });
    });

    it("is refused to everyone else", async () => {
      const { buyer, paymentId } = await pending();
      for (const user of [buyer, await kit.fx.seller()]) {
        await expect(confirm(paymentId, {}, user)).rejects.toMatchObject({ code: "DC403" });
        for (const [name, ...args] of [
          ["admin_reject_payment", paymentId, "Reason here"],
          ["admin_dismiss_mismatch", paymentId, "Reason here"],
          ["admin_credit_record", randomUUID(), buyer, "Reason here"],
          ["admin_adjust_credit", buyer, 100, "Reason here", randomUUID()],
          ["admin_record_cash_refund", buyer, 100, "cash", "REF-1", "Reason", randomUUID()],
          ["admin_cancel_order", randomUUID(), "Reason here"],
          ["admin_quote_record_credit", randomUUID(), buyer],
        ] as [string, ...unknown[]][]) {
          await expect(kit.call(user, name, ...args), name).rejects.toMatchObject({
            code: "DC403",
          });
        }
      }
    });
  });

  describe("money that no order can accept", () => {
    async function mismatched(amount = "2.00") {
      const payment = await pending();
      const record = await kit.providerRecord(payment.txid, { amount });
      await kit.verify(payment.paymentId);
      return { ...payment, record };
    }
    const openMismatch = async (paymentId: string) =>
      (
        await kit.run(kit.admin, "select 1 from public.open_payment_mismatches where id = $1", [
          paymentId,
        ])
      ).length;

    it("becomes credit at the order's exchange rate, once", async () => {
      const { buyer, order, record, paymentId } = await mismatched();
      expect(await openMismatch(paymentId)).toBe(1);
      // 2.00 USDT at 129.5 = KES 259.00
      expect(await kit.call(kit.admin, "admin_quote_record_credit", record, buyer)).toBe("25900");
      await kit.call(kit.admin, "admin_credit_record", record, buyer, "Underpaid order");
      expect(await kit.credit(buyer)).toBe(25900);
      expect(await openMismatch(paymentId)).toBe(0);
      await expect(
        kit.call(kit.admin, "admin_credit_record", record, buyer, "Underpaid order"),
      ).rejects.toMatchObject({ code: "DC409" });
      await expect(
        kit.submit(buyer, order, (await kit.row("select transaction_id as t from public.provider_transactions where id = $1", [record])).t),
      ).resolves.toMatchObject({ result: "duplicate" });
    });

    it("lets the credit and a second payment complete the order", async () => {
      const { buyer, order, record } = await mismatched();
      await kit.call(kit.admin, "admin_credit_record", record, buyer, "Underpaid order");
      await expect(kit.call(buyer, "apply_credit", order, 25900)).resolves.toBe("applied");
      const rest = (await kit.request(order))!;
      // KES 41.00 left, rounded up to the next USDT cent.
      expect(rest).toMatchObject({ settles: 4100, amount: "0.320000" });
      const { paymentId, txid } = await kit.submit(buyer, order);
      await kit.providerRecord(txid, { amount: "0.32" });
      await expect(kit.verify(paymentId)).resolves.toBe("released");
      expect(await kit.orderState(order)).toMatchObject({
        status: "available",
        access_basis: "verified_payment",
        credit: 25900,
      });
      expect(await kit.orderBooks(order)).toEqual({
        cash: 4100,
        buyer_credit: 25900,
        order_funds: -PRICE_CENTS,
      });
      expect(await kit.credit(buyer)).toBe(0);
      expect(await kit.ledgerCheck()).toEqual([]);
    });

    it("cannot be credited while a payment with that id is pending", async () => {
      const { buyer, txid } = await pending();
      const record = await kit.providerRecord(txid);
      await expect(
        kit.call(kit.admin, "admin_credit_record", record, buyer, "Too early"),
      ).rejects.toMatchObject({ code: "DC409" });
    });

    it("cannot be credited twice by verifying afterwards", async () => {
      const buyer = await kit.fx.buyer();
      const txid = kit.newTxid();
      const record = await kit.providerRecord(txid);
      await kit.call(kit.admin, "admin_credit_record", record, buyer, "Paid without an order");
      const order = await kit.placeOrder(buyer);
      await expect(kit.submit(buyer, order, txid)).resolves.toMatchObject({
        result: "duplicate",
      });
    });

    it("can be recorded by hand and credited in one step", async () => {
      const buyer = await kit.fx.buyer();
      const record = (txid: string) =>
        kit.call(
          kit.admin,
          "admin_record_receipt",
          buyer,
          txid,
          "KES",
          "150.505",
          PAYBILL,
          new Date(),
          "Paid after cancelling",
        );
      await expect(record("QWE12345")).resolves.toBe("15050");
      await expect(record("qwe12345")).rejects.toMatchObject({ code: "DC409" });
      expect(await kit.buyerBooks(buyer)).toEqual({ cash: 15050, buyer_credit: -15050 });
    });

    it("can be closed without credit", async () => {
      const { buyer, paymentId } = await mismatched();
      await kit.call(kit.admin, "admin_dismiss_mismatch", paymentId, "Not this buyer's money");
      expect(await openMismatch(paymentId)).toBe(0);
      expect(await kit.credit(buyer)).toBe(0);
      await expect(
        kit.call(kit.admin, "admin_dismiss_mismatch", paymentId, "Again please"),
      ).rejects.toMatchObject({ code: "DC409" });
    });
  });

  it("limits how often the provider is asked", async () => {
    const claim = () => kit.service("claim_provider_sync", "binance_pay", 30);
    expect(await claim()).toBe(true);
    expect(await claim()).toBe(false);
    await kit.db.pool.query("update public.provider_sync_state set next_allowed_at = now()");
    expect(await claim()).toBe(true);
    await kit.service("finish_provider_sync", "binance_pay", null, "Rate limited", 600);
    const state = await kit.row(
      "select last_error, next_allowed_at > now() + interval '9 minutes' as backing_off from public.provider_sync_state",
    );
    expect(state).toEqual({ last_error: "Rate limited", backing_off: true });
  });
});
