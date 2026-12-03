import { createPaymentKit } from "./payments-kit";

/** What a checker earns in these fixtures, in KES cents. Differs from the price. */
export const RATE_CENTS = 17500;

/** TEST FIXTURES ONLY. Drives booking through the same functions the app calls. */
export async function createBookingKit() {
  const kit = await createPaymentKit();
  const { db, fx, admin, call, row, rows, service } = kit;
  await call(admin, "admin_set_booking", true);

  /** An approved checker with an approved rate. */
  async function checker({ rate = RATE_CENTS }: { rate?: number | null } = {}) {
    const id = await fx.seller();
    if (rate !== null) {
      await call(admin, "set_seller_rate", id, fx.serviceTypeId, rate, null);
    }
    return id;
  }

  const documentOf = async (orderId: string) =>
    (await row("select id from public.documents where order_id = $1", [orderId])).id as string;

  const scan = async (orderId: string, clean = true) =>
    call(admin, "admin_record_document_scan", await documentOf(orderId), clean, "Fixture scan");

  /** A paid order in the pool. `scanned: false` leaves its file unscanned. */
  async function openOrder({ scanned = true }: { scanned?: boolean } = {}) {
    const buyer = await fx.buyer();
    const order = await kit.placeOrder(buyer);
    const { txid, paymentId } = await kit.submit(buyer, order);
    await kit.providerRecord(txid);
    await kit.verify(paymentId);
    if (scanned) await scan(order);
    return { buyer, order };
  }

  const rateOf = async (seller: string) =>
    (
      await row(
        `select id from public.seller_rates
         where seller_id = $1 and service_type_id = $2 and status = 'approved'`,
        [seller, fx.serviceTypeId],
      )
    )?.id as string;

  const pool = (seller: string) =>
    kit.run(seller, "select * from public.seller_open_jobs()");
  const inPool = async (seller: string, order: string) =>
    (await pool(seller)).some((job) => job.order_id === order);

  async function book(seller: string, order: string, minutes = 60, rateId?: string) {
    return call(seller, "book_order", order, rateId ?? (await rateOf(seller)), minutes);
  }

  /** Edits records no application code may edit, to stand in for time passing. */
  async function rewrite(sql: string, values: unknown[]) {
    const client = await db.pool.connect();
    try {
      await client.query("begin");
      await client.query("set local session_replication_role = replica");
      await client.query(sql, values);
      await client.query("commit");
    } finally {
      client.release();
    }
  }

  /** Makes a booked order's upload time pass, at `due` or a moment ago. */
  async function overdue(order: string, due = new Date(Date.now() - 1000)) {
    await rewrite(
      `update public.order_assignments
       set upload_due_at = $2, assigned_at = $2::timestamptz - interval '1 hour'
       where order_id = $1 and released_at is null`,
      [order, due],
    );
    await rewrite(
      `update public.orders
       set upload_due_at = $2, created_at = $2::timestamptz - interval '2 hours'
       where id = $1`,
      [order, due],
    );
  }

  /** Makes the buyer's deadline pass, and with it any upload time. */
  async function pastDeadline(order: string) {
    const assigned = await row("select status from public.orders where id = $1", [order]);
    if (assigned.status === "assigned") await overdue(order, new Date(Date.now() - 2000));
    await rewrite(
      `update public.orders
       set buyer_deadline_at = now() - interval '1 second',
           created_at = now() - interval '3 hours'
       where id = $1`,
      [order],
    );
  }

  /** Leaves an order with this long before the buyer's deadline. */
  const timeLeft = (order: string, seconds: number) =>
    rewrite(
      `update public.orders
       set buyer_deadline_at = now() + make_interval(secs => $2),
           created_at = now() - interval '3 hours'
       where id = $1`,
      [order, seconds],
    );

  const process = (order: string) =>
    service("process_order_deadline", order) as Promise<string>;
  const due = async () =>
    db.asService(async (c) =>
      (await c.query("select public.due_deadlines(500) as id")).rows.map((r) => r.id as string),
    );

  /** A released order authorised on pay later, with nothing paid. */
  async function payLaterOrder() {
    const buyer = await fx.buyer();
    const order = await kit.placeOrder(buyer);
    await db.asService(async (c) => {
      await c.query(
        `insert into public.pay_later_accounts (buyer_id, status, approved_by)
         values ($1, 'approved', $2)`,
        [buyer, admin],
      );
      await c.query(
        `update public.orders set status = 'available', access_basis = 'pay_later',
           access_granted_at = now() where id = $1`,
        [order],
      );
    });
    await scan(order);
    return { buyer, order };
  }

  const orderRow = (order: string) =>
    row(
      `select status, assigned_seller_id as seller, upload_due_at, buyer_deadline_at,
         cancellation_reason from public.orders where id = $1`,
      [order],
    );
  const assignments = (order: string) =>
    rows(
      `select seller_id as seller, agreed_rate_kes_cents::int as rate, release_reason as reason,
         upload_due_at, assigned_at, released_at
       from public.order_assignments where order_id = $1 order by assigned_at, released_at`,
      [order],
    );
  const sellerStatus = async (seller: string) =>
    (await row("select status from public.seller_profiles where user_id = $1", [seller]))
      .status as string;
  const notifications = (user: string) =>
    rows(
      `select kind, title, body from public.notifications where user_id = $1 and channel = 'in_app'
       order by created_at, kind`,
      [user],
    );

  return {
    ...kit,
    checker,
    documentOf,
    scan,
    openOrder,
    payLaterOrder,
    rateOf,
    pool,
    inPool,
    book,
    rewrite,
    overdue,
    pastDeadline,
    timeLeft,
    process,
    due,
    orderRow,
    assignments,
    sellerStatus,
    notifications,
  };
}

export type BookingKit = Awaited<ReturnType<typeof createBookingKit>>;
