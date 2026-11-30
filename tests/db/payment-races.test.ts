import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createPaymentKit, PRICE_CENTS, type PaymentKit } from "./payments-kit";

// Each case starts several transactions at once, on separate connections. They
// are repeated because a single round can pass by luck.
const ROUNDS = 8;

describe("concurrent financial requests", () => {
  let kit: PaymentKit;
  beforeAll(async () => {
    kit = await createPaymentKit();
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  const settle = async <T>(attempts: Promise<T>[]) => {
    const results = await Promise.allSettled(attempts);
    return {
      values: results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])),
      codes: results.flatMap((r) =>
        r.status === "rejected" ? [(r.reason as { code?: string }).code] : [],
      ),
    };
  };
  const count = async (sql: string, values: unknown[]) =>
    (await kit.rows(sql, values)).length;

  async function pending() {
    const buyer = await kit.fx.buyer();
    const order = await kit.placeOrder(buyer);
    const payment = await kit.submit(buyer, order);
    return { buyer, order, ...payment };
  }

  it("verifies a payment once when checked many times together", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const { order, txid, paymentId } = await pending();
      await kit.providerRecord(txid);
      const { values, codes } = await settle(
        Array.from({ length: 5 }, () => kit.verify(paymentId)),
      );
      expect(codes).toEqual([]);
      expect(values.sort()).toEqual(["released", ...Array(4).fill("unchanged")]);
      expect(
        await count(
          "select 1 from public.ledger_journal where order_id = $1 and event = 'payment_received'",
          [order],
        ),
      ).toBe(1);
      expect(
        await count(
          "select 1 from public.order_status_history where order_id = $1 and to_status = 'available'",
          [order],
        ),
      ).toBe(1);
    }
  });

  it("gives one transaction id to one of two buyers submitting together", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const txid = kit.newTxid();
      const buyers = [await kit.fx.buyer(), await kit.fx.buyer()];
      const requests: string[] = [];
      for (const buyer of buyers) {
        requests.push((await kit.request(await kit.placeOrder(buyer)))!.id);
      }
      const { values, codes } = await settle(
        buyers.map((buyer, i) => kit.call(buyer, "submit_payment", requests[i], txid)),
      );
      expect(codes).toEqual([]);
      expect(values.sort()).toEqual(["duplicate", "submitted"]);
      expect(
        await count("select 1 from public.payments where provider_transaction_id = $1", [txid]),
      ).toBe(1);
    }
  });

  it("creates one payment from a double submission", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const buyer = await kit.fx.buyer();
      const order = await kit.placeOrder(buyer);
      const request = (await kit.request(order))!.id;
      const txid = kit.newTxid();
      const { values } = await settle(
        [0, 1, 2].map(() => kit.call(buyer, "submit_payment", request, txid)),
      );
      expect(values).toEqual(Array(3).fill("submitted"));
      expect(await count("select 1 from public.payments where order_id = $1", [order])).toBe(1);
    }
  });

  it("lets either the confirmation or the withdrawal win, never both", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const { buyer, order, txid, paymentId } = await pending();
      await kit.providerRecord(txid);
      await settle<unknown>([
        kit.verify(paymentId),
        kit.call(buyer, "withdraw_payment", paymentId),
      ]);
      const { status } = await kit.paymentState(paymentId);
      const state = await kit.orderState(order);
      expect([status, state.status]).toEqual(
        status === "verified" ? ["verified", "available"] : ["rejected", "awaiting_payment"],
      );
    }
  });

  it("uses a record once: for the order or as credit", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const buyer = await kit.fx.buyer();
      const order = await kit.placeOrder(buyer);
      const txid = kit.newTxid();
      const record = await kit.providerRecord(txid);
      const request = (await kit.request(order))!.id;
      await settle<unknown>([
        (async () => {
          await kit.call(buyer, "submit_payment", request, txid);
          const payment = await kit.row(
            "select id from public.payments where order_id = $1",
            [order],
          );
          if (payment) await kit.verify(payment.id);
        })(),
        kit.call(kit.admin, "admin_credit_record", record, buyer, "Credit this money"),
      ]);
      expect(
        await count("select 1 from public.provider_transaction_uses where record_id = $1", [
          record,
        ]),
      ).toBeLessThanOrEqual(1);
      const released = (await kit.orderState(order)).status === "available";
      const credited = (await kit.credit(buyer)) > 0;
      expect(released && credited).toBe(false);
    }
  });

  it("credits a record once", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const buyer = await kit.fx.buyer();
      const record = await kit.providerRecord(kit.newTxid());
      const { values, codes } = await settle(
        [0, 1, 2].map(() =>
          kit.call(kit.admin, "admin_credit_record", record, buyer, "Credit this money"),
        ),
      );
      expect(values).toHaveLength(1);
      expect(codes).toEqual(["DC409", "DC409"]);
      // 2.32 USDT at 129.5 = KES 300.44
      expect(await kit.credit(buyer)).toBe(30044);
    }
  });

  it("spends credit once when two orders want it", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const buyer = await kit.fx.buyer();
      await kit.grant(buyer, PRICE_CENTS);
      const orders = [await kit.placeOrder(buyer), await kit.placeOrder(buyer)];
      const { values, codes } = await settle(
        orders.map((order) => kit.call(buyer, "apply_credit", order, PRICE_CENTS)),
      );
      expect(values).toEqual(["released"]);
      expect(codes).toEqual(["DC409"]);
      expect(await kit.credit(buyer)).toBe(0);
    }
  });

  it("never refunds more cash than the buyer holds", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const buyer = await kit.fx.buyer();
      await kit.grant(buyer, 1000);
      const { values, codes } = await settle(
        [0, 1, 2].map(() =>
          kit.call(
            kit.admin,
            "admin_record_cash_refund",
            buyer,
            1000,
            "cash",
            randomUUID(),
            "Refund in cash",
            randomUUID(),
          ),
        ),
      );
      expect(values).toHaveLength(1);
      expect(codes).toEqual(["DC409", "DC409"]);
      expect(await kit.credit(buyer)).toBe(0);
    }
  });

  it("survives payment-method changes while buyers are paying", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const buyer = await kit.fx.buyer();
      await kit.grant(buyer, 1000);
      const order = await kit.placeOrder(buyer);
      const { codes } = await settle<unknown>([
        kit.call(buyer, "apply_credit", order, 1000),
        kit.call(kit.admin, "set_payment_method", "KES", "M-Pesa", `PAY-${round}`, ""),
      ]);
      expect(codes).toEqual([]);
      expect(await kit.request(order, "KES")).toMatchObject({
        settles: PRICE_CENTS - 1000,
        receiver: `PAY-${round}`,
      });
    }
  });

  it("leaves the books balanced", async () => {
    expect(await kit.ledgerCheck()).toEqual([]);
  });
});
