import { randomUUID } from "node:crypto";

import { createFixtures, createTestDatabase } from "./harness";

export const BINANCE_ID = "123456789";
export const PAYBILL = "PAYBILL-400200";
/** KES 300.00 at 129.5000 KES per USDT, rounded up. */
export const PRICE_CENTS = 30000;
export const PRICE_USDT = "2.32";

/** TEST FIXTURES ONLY. Drives payments through the same functions the app calls. */
export async function createPaymentKit() {
  const db = await createTestDatabase();
  const fx = await createFixtures(db);
  const admin = fx.adminId;

  const run = (userId: string, sql: string, values: unknown[] = []) =>
    db.asUserCommit(userId, async (c) => (await c.query(sql, values)).rows);
  /** Calls a public function as a signed-in user and returns its value. */
  const call = async (userId: string, name: string, ...values: unknown[]) =>
    (
      await run(
        userId,
        `select public.${name}(${values.map((_, i) => `$${i + 1}`).join(", ")}) as v`,
        values,
      )
    )[0]!.v;
  const service = async (name: string, ...values: unknown[]) =>
    db.asService(async (c) => {
      const { rows } = await c.query(
        `select public.${name}(${values.map((_, i) => `$${i + 1}`).join(", ")}) as v`,
        values,
      );
      return rows[0]!.v;
    });
  const row = async (sql: string, values: unknown[] = []) =>
    (await db.pool.query(sql, values)).rows[0];
  const rows = async (sql: string, values: unknown[] = []) =>
    (await db.pool.query(sql, values)).rows;

  const rateId = String(await call(admin, "set_exchange_rate", 129.5));
  const priceId = (await call(admin, "set_buyer_price", fx.serviceTypeId, 360, PRICE_CENTS)) as string;
  const setMethods = async () => {
    await call(admin, "set_payment_method", "USDT", "Binance Pay", BINANCE_ID, "", "binance_pay");
    await call(admin, "set_payment_method", "KES", "M-Pesa", PAYBILL, "");
  };
  await setMethods();

  async function placeOrder(buyer: string) {
    const [upload] = await run(
      buyer,
      "select * from public.register_upload('essay.pdf', 'application/pdf', 1000)",
    );
    await service(
      "record_upload_inspection",
      upload!.upload_id,
      true,
      "a".repeat(64),
      "pending",
      `orders/${randomUUID()}`,
    );
    return (await call(buyer, "place_order", upload!.upload_id, priceId, rateId, false, "")) as string;
  }

  const request = async (orderId: string, currency: "USDT" | "KES" = "USDT") =>
    (
      await row(
        `select id, amount::text, settles_kes_cents::int as settles, receiver
         from public.payment_requests
         where order_id = $1 and currency = $2 and superseded_at is null`,
        [orderId, currency],
      )
    ) as { id: string; amount: string; settles: number; receiver: string } | undefined;

  const newTxid = () => `TX-${randomUUID()}`;

  async function submit(
    buyer: string,
    orderId: string,
    txid = newTxid(),
    currency: "USDT" | "KES" = "USDT",
  ) {
    const current = await request(orderId, currency);
    const result = (await call(buyer, "submit_payment", current!.id, txid)) as string;
    const payment = await row(
      `select id from public.payments
       where order_id = $1 and lower(provider_transaction_id) = lower($2)
       order by created_at desc limit 1`,
      [orderId, txid],
    );
    return { result, txid, paymentId: payment?.id as string };
  }

  /** A record as the Binance adapter would save it. */
  const providerRecord = (
    txid: string,
    overrides: { amount?: string; currency?: string; receiver?: string; paidAt?: Date } = {},
  ) =>
    service(
      "record_provider_transaction",
      "binance_pay",
      txid,
      overrides.currency ?? "USDT",
      overrides.amount ?? PRICE_USDT,
      overrides.receiver ?? BINANCE_ID,
      overrides.paidAt ?? new Date(),
    ) as Promise<string>;

  const verify = (paymentId: string) =>
    service("verify_pending_payment", paymentId) as Promise<string>;

  const orderState = (orderId: string) =>
    row(
      `select o.status, o.access_basis, c.settled_at is not null as settled,
         c.voided_at is not null as voided, c.credit_applied_kes_cents::int as credit
       from public.orders o join public.order_charges c on c.order_id = o.id
       where o.id = $1`,
      [orderId],
    );
  const paymentState = (paymentId: string) =>
    row("select status, failure_reason from public.payments where id = $1", [paymentId]);
  const credit = async (buyer: string) =>
    Number(
      (
        await row(
          "select coalesce(sum(amount_kes_cents), 0) as v from public.credit_ledger where buyer_id = $1",
          [buyer],
        )
      ).v,
    );
  const grant = (buyer: string, cents: number) =>
    call(admin, "admin_adjust_credit", buyer, cents, "Fixture credit", randomUUID());

  /** Account totals, debits positive; accounts with nothing posted are absent. */
  const books = async (where = "true", values: unknown[] = []) =>
    Object.fromEntries(
      (
        await rows(
          `select l.account, sum(l.amount_kes_cents)::int as total
           from public.ledger_lines l join public.ledger_journal j on j.id = l.journal_id
           where ${where} group by l.account having sum(l.amount_kes_cents) <> 0`,
          values,
        )
      ).map((r) => [r.account, r.total]),
    ) as Record<string, number>;
  const orderBooks = (orderId: string) => books("j.order_id = $1", [orderId]);
  const buyerBooks = (buyer: string) => books("j.buyer_id = $1", [buyer]);

  const ledgerCheck = async () =>
    (await run(admin, "select * from public.admin_ledger_check()")).filter((r) => !r.passed);

  return {
    db,
    fx,
    admin,
    run,
    call,
    service,
    row,
    rows,
    setMethods,
    placeOrder,
    request,
    newTxid,
    submit,
    providerRecord,
    verify,
    orderState,
    paymentState,
    credit,
    grant,
    books,
    orderBooks,
    buyerBooks,
    ledgerCheck,
  };
}

export type PaymentKit = Awaited<ReturnType<typeof createPaymentKit>>;
