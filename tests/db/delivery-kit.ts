import { createHash, randomUUID } from "node:crypto";

import { createBookingKit } from "./booking-kit";

export const KINDS = ["ai_report", "similarity_report", "screenshot"] as const;
export type Kind = (typeof KINDS)[number];

/** TEST FIXTURES ONLY. Drives report delivery and claims through the real functions. */
export async function createDeliveryKit() {
  const kit = await createBookingKit();
  const { run, call, service, row, rows, admin, fx, db } = kit;

  const hash = () => createHash("sha256").update(randomUUID()).digest("hex");

  /** Registers and inspects one file, as the upload route would. */
  async function upload(
    seller: string,
    order: string,
    kind: Kind,
    options: { scan?: "clean" | "pending" | "infected"; sha?: string } = {},
  ) {
    const mime = kind === "screenshot" ? "image/png" : "application/pdf";
    const [item] = await run(
      seller,
      "select * from public.register_report_upload($1, $2, $3, $4, $5)",
      [order, kind, `${kind}.${kind === "screenshot" ? "png" : "pdf"}`, mime, 1000],
    );
    const scan = options.scan ?? "clean";
    await service(
      "record_report_inspection",
      item!.upload_id,
      scan !== "infected",
      options.sha ?? hash(),
      scan,
      scan !== "infected" ? `reports/${randomUUID()}` : null,
      scan !== "infected" ? null : "Failed the scan",
    );
    return item!.upload_id as string;
  }

  async function uploadAll(
    seller: string,
    order: string,
    scan: "clean" | "pending" = "clean",
    kinds: readonly Kind[] = KINDS,
  ) {
    const ids: Partial<Record<Kind, string>> = {};
    for (const kind of kinds) ids[kind] = await upload(seller, order, kind, { scan });
    return ids;
  }

  const submit = (seller: string, order: string, note: string | null = null) =>
    call(seller, "submit_reports", order, note) as Promise<string>;

  /** A booked order with nothing uploaded. */
  async function booked() {
    const { buyer, order } = await kit.openOrder();
    const seller = await kit.checker();
    await kit.book(seller, order);
    return { buyer, order, seller };
  }

  /** An order whose reports have been delivered, with the buyer's window open. */
  async function delivered() {
    const job = await booked();
    await uploadAll(job.seller, job.order);
    expectOutcome(await submit(job.seller, job.order), "delivered");
    return job;
  }

  function expectOutcome(actual: string, expected: string) {
    if (actual !== expected) throw new Error(`Expected ${expected}, got ${actual}`);
  }

  /** Makes the buyer's problem window, and any claim answer time, pass. */
  const windowPassed = async (order: string) => {
    await kit.rewrite(
      "update public.orders set review_ends_at = now() - interval '1 second' where id = $1",
      [order],
    );
    await kit.rewrite(
      `update public.claims set seller_response_due_at = now() - interval '1 second'
       where order_id = $1 and seller_response_due_at is not null`,
      [order],
    );
  };

  const order = (id: string) =>
    row(
      `select status, reports_submitted_at, delivered_at, review_ends_at, completed_at,
         assigned_seller_id as seller from public.orders where id = $1`,
      [id],
    );
  const claims = (id: string) =>
    rows(
      `select id, category, severity, status, seller_action, source
       from public.claims where order_id = $1 order by opened_at`,
      [id],
    );
  const earnings = (id: string) =>
    rows(
      `select amount_kes_cents::int as amount, status, hold_reason
       from public.seller_earnings where order_id = $1 order by created_at`,
      [id],
    );

  const resolve = (claim: string, action: string, note = "Decision recorded") =>
    call(admin, "admin_resolve_claim", claim, action, note);

  return {
    ...kit,
    db,
    fx,
    hash,
    upload,
    uploadAll,
    submit,
    booked,
    delivered,
    windowPassed,
    order,
    claims,
    earnings,
    resolve,
  };
}

export type DeliveryKit = Awaited<ReturnType<typeof createDeliveryKit>>;
