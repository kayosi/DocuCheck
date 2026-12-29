// The order workflow on the Store (Firestore in production). This is the port of
// place_order, book_order, process_order_deadline, cancel_with_credit and
// reopen_order. Every function runs in one transaction and reads before it writes.
//
// Collections used (docs/FIREBASE_DATA_MODEL.md): orders, orders/{id}/history,
// assignments, sellers, sellerRates, buyerPrices, serviceTypes, uploads, documents,
// paymentMethods, payments, settings, notifications, plus the ledger from phase 11.

import { MAX_ACTIVE_JOBS_PER_SELLER, ORDER_TRANSITIONS, type OrderStatus } from "@/features/orders/status";
import { AppError } from "@/lib/errors";
import { kesCentsToUsdt } from "@/lib/money";
import { prepareOpenRequests } from "./payment-requests";
import { writeAudit } from "@/lib/store/audit";
import { keyId, newId } from "@/lib/store/keys";
import { prepareCreditEntry } from "@/lib/store/ledger";
import { prepareNext } from "@/lib/store/counter";
import type { Doc, Store, Tx } from "@/lib/store/types";

export const MIN_DELIVERY_MINUTES = 5;
export const HANDOVER_MINUTES = 5;
export const MISSED_DEADLINE_LIMIT = 3;
export const UNPAID_ORDER_LIMIT = 10;
const MINUTE = 60_000;
const NAIROBI_OFFSET_MS = 3 * 60 * MINUTE; // Nairobi has no daylight saving.

export type Deps = { store: Store; now: () => Date };

export const iso = (ms: number) => new Date(ms).toISOString();
export const ms = (value: unknown) => new Date(value as string).getTime();
export const kes = (cents: number) => `KES ${(cents / 100).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const ref = (orderNumber: unknown) => `DC-${orderNumber}`;

/** The calendar day in Nairobi, "2026-12-26". */
export const nairobiDay = (value: string) => iso(ms(value) + NAIROBI_OFFSET_MS).slice(0, 10);
export function nairobiTime(value: string): string {
  const d = new Date(ms(value) + NAIROBI_OFFSET_MS);
  const month = d.toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCDate()} ${month}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} EAT`;
}

// What may leave the website as email or Telegram. The sender decides the channel
// when it sends, from the person's role, so these only mark a message as worth trying.
const OUTBOUND_USER = /^(order|claim|payment|paylater|account|job|pool|chat|seller|report)\./;
const OUTBOUND_ADMIN = /^claim\.(opened|escalated|disagreed|system)$|^report\.expired$/;
const outboundFields = (eligible: boolean, at: string) => ({ dispatch: eligible ? "pending" : "none", attempts: 0, nextAttemptAt: at, sentAt: null, lastError: null });

/** Where a notification is stored, so a caller can tell whether it was already sent. */
export const notificationPath = (userId: string, dedupe: string) => `notifications/${keyId(`${userId}:${dedupe}`)}`;

export function notify(tx: Tx, userId: string, kind: string, title: string, body: string, dedupe: string, at: string) {
  // The id comes from the dedupe key, so the same event cannot notify twice.
  tx.create(`notifications/${keyId(`${userId}:${dedupe}`)}`, {
    userId, audience: "user", kind, title, body, readAt: null, at, ...outboundFields(OUTBOUND_USER.test(kind), at),
  });
}
export function notifyAdmins(tx: Tx, kind: string, title: string, body: string, dedupe: string, at: string) {
  tx.create(`notifications/${keyId(`admins:${dedupe}`)}`, {
    userId: null, audience: "admin", kind, title, body, readAt: null, at, ...outboundFields(OUTBOUND_ADMIN.test(kind), at),
  });
}

export function transition(
  tx: Tx, orderId: string, order: Doc, to: OrderStatus, reason: string, patch: Doc, at: string, actorId: string | null,
) {
  const from = order.status as OrderStatus;
  if (!ORDER_TRANSITIONS[from].includes(to)) {
    throw new AppError("CONFLICT", `An order cannot move from ${from} to ${to}.`);
  }
  const seq = ((order.historyCount as number) ?? 0) + 1;
  tx.update(`orders/${orderId}`, { ...patch, status: to, historyCount: seq, updatedAt: at });
  tx.create(`orders/${orderId}/history/${String(seq).padStart(6, "0")}`, {
    from, to, reason: reason.slice(0, 500), actorId, at,
  });
}

// ---------------------------------------------------------------------------
// Placing an order
// ---------------------------------------------------------------------------
export type PlaceOrderInput = {
  buyerId: string;
  uploadId: string;
  priceId: string;
  exchangeRateId: string | number;
  requiresScreenshot: boolean;
  evidenceNote: string;
};

export async function placeOrder(deps: Deps, input: PlaceOrderInput): Promise<string> {
  const note = input.evidenceNote.trim();
  if (note.length > 500) throw new AppError("VALIDATION", "Use 500 characters or fewer");

  return deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const upload = await tx.get(`uploads/${input.uploadId}`);
    if (!upload || upload.buyerId !== input.buyerId) throw new AppError("NOT_FOUND", "Upload not found");
    // A repeated submission returns the order already created.
    if (upload.status === "used") return upload.orderId as string;
    if (upload.status !== "verified" || upload.scanStatus === "infected") {
      throw new AppError("CONFLICT", "This file cannot be used. Upload it again");
    }
    if (ms(upload.expiresAt) <= ms(at)) {
      throw new AppError("CONFLICT", "This upload has expired. Upload the file again");
    }

    const methods = await tx.query({ collection: "paymentMethods", where: [["retired", false]], limit: 10 });
    if (methods.length === 0) throw new AppError("CONFLICT", "Ordering is not available yet");

    const price = await tx.get(`buyerPrices/${input.priceId}`);
    const service = price ? await tx.get(`serviceTypes/${price.serviceTypeId as string}`) : null;
    if (!price || price.retired || !service || !service.isActive) {
      throw new AppError("CONFLICT", "That price has changed. Check the new amount and confirm again");
    }
    const rate = await tx.get("settings/exchangeRate");
    if (!rate) throw new AppError("CONFLICT", "Ordering is not available yet");
    if (rate.id !== input.exchangeRateId) {
      throw new AppError("CONFLICT", "The exchange rate has changed. Check the new amount and confirm again");
    }

    const unpaid = await tx.query({
      collection: "orders",
      where: [["buyerId", input.buyerId], ["status", "awaiting_payment"]],
      limit: UNPAID_ORDER_LIMIT + 1,
    });
    if (unpaid.filter((o) => ms(o.data.buyerDeadlineAt) > ms(at)).length >= UNPAID_ORDER_LIMIT) {
      throw new AppError("RATE_LIMITED", `You have ${UNPAID_ORDER_LIMIT} unpaid orders. Pay for or cancel one first`);
    }

    const counter = await prepareNext(tx, "orders");
    const orderId = newId();
    const requests = await prepareOpenRequests(tx, {
      orderId, buyerId: input.buyerId, outstandingKesCents: price.priceKesCents as number,
      kesPerUsdt: rate.kesPerUsdt as string, at,
    });
    const turnaround = price.turnaroundMinutes as number;
    const priceKes = price.priceKesCents as number;

    counter.apply();
    tx.create(`orders/${orderId}`, {
      orderNumber: counter.value,
      buyerId: input.buyerId,
      serviceTypeId: price.serviceTypeId,
      status: "awaiting_payment",
      accessBasis: null,
      buyerDeadlineAt: iso(ms(at) + turnaround * MINUTE),
      turnaroundMinutes: turnaround,
      requiresScreenshot: input.requiresScreenshot,
      evidenceNote: note,
      assignedSellerId: null,
      uploadDueAt: null,
      historyCount: 1,
      charge: {
        priceKesCents: priceKes,
        kesPerUsdt: rate.kesPerUsdt,
        priceUsdt: kesCentsToUsdt(priceKes, rate.kesPerUsdt as string),
        creditAppliedKesCents: 0,
        receivedKesCents: 0,
        settledAt: null,
        voidedAt: null,
      },
      createdAt: at,
      updatedAt: at,
    });
    tx.create(`orders/${orderId}/history/000001`, {
      from: null, to: "awaiting_payment", reason: "Order placed", actorId: input.buyerId, at,
    });
    tx.create(`documents/${newId()}`, {
      orderId, uploadedBy: input.buyerId, storagePath: upload.storagePath,
      originalFilename: upload.originalFilename, mimeType: upload.mimeType, sizeBytes: upload.sizeBytes,
      sha256: upload.sha256, scanStatus: upload.scanStatus, scannedAt: upload.scannedAt ?? null,
      deletedAt: null, createdAt: at,
    });
    tx.update(`uploads/${input.uploadId}`, { status: "used", orderId });
    requests.apply();
    return orderId;
  });
}

// ---------------------------------------------------------------------------
// Cancelling with credit (shared by the buyer, the administrator and deadlines)
// ---------------------------------------------------------------------------
type Cancelled = { creditedKesCents: number };

/** Reads what is needed now; the returned function writes. Call inside a transaction. */
export async function prepareCancel(
  tx: Tx, orderId: string, order: Doc, reason: string, at: string, actorId: string | null,
  options: { releaseActiveAssignment: boolean; receivedKesCents?: number },
): Promise<{ apply(): void; credited: number }> {
  const charge = (order.charge ?? null) as Doc | null;
  let received = 0;
  if (options.receivedKesCents !== undefined) {
    received = options.receivedKesCents;
  } else if (charge) {
    received = charge.settledAt
      ? (charge.priceKesCents as number)
      : (charge.creditAppliedKesCents as number) + (charge.receivedKesCents as number);
  }
  const assignments = options.releaseActiveAssignment
    ? await tx.query({ collection: "assignments", where: [["orderId", orderId], ["releasedAt", null]] })
    : [];
  const requests = await prepareOpenRequests(tx, {
    orderId, buyerId: order.buyerId as string, outstandingKesCents: 0,
    kesPerUsdt: (charge?.kesPerUsdt as string | undefined) ?? "1", at,
  });
  const entry =
    received > 0
      ? await prepareCreditEntry(tx, {
          buyerId: order.buyerId as string,
          amountKesCents: received,
          entryType: "cancellation_credit",
          orderId,
          idempotencyKey: `cancel:${orderId}`,
          at,
        })
      : null;
  return {
    credited: received,
    apply: () => {
      for (const a of assignments) {
        tx.update(a.path, { releasedAt: at, releaseReason: "order_cancelled" });
      }
      transition(tx, orderId, order, "cancelled", reason, {
        cancelledAt: at,
        cancellationReason: reason.slice(0, 500),
        assignedSellerId: null,
        uploadDueAt: null,
        ...(charge && !charge.settledAt && !charge.voidedAt ? { charge: { ...charge, voidedAt: at } } : {}),
      }, at, actorId);
      entry?.apply();
      requests.apply();
    },
  };
}

/** A buyer cancels an order nothing has been paid or released for. */
export async function buyerCancelOrder(deps: Deps, buyerId: string, orderId: string): Promise<Cancelled> {
  return deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const order = await tx.get(`orders/${orderId}`);
    if (!order || order.buyerId !== buyerId) throw new AppError("NOT_FOUND");
    if (order.status !== "awaiting_payment") {
      throw new AppError("CONFLICT", "This order can no longer be cancelled.");
    }
    const payments = await tx.query({ collection: "payments", where: [["orderId", orderId]] });
    if (payments.some((p) => p.data.status === "pending" || p.data.status === "verified")) {
      throw new AppError("CONFLICT", "A payment has been recorded for this order, so it cannot be cancelled.");
    }
    const cancel = await prepareCancel(tx, orderId, order, "Cancelled by the buyer", at, buyerId, {
      releaseActiveAssignment: false,
    });
    cancel.apply();
    return { creditedKesCents: cancel.credited };
  });
}

// ---------------------------------------------------------------------------
// Booking
// ---------------------------------------------------------------------------
export type BookingBlocker = "suspended" | "booking_closed" | "no_delivery_time" | "no_rate" | "job_limit";

const BLOCKER_MESSAGE: Record<BookingBlocker, string> = {
  suspended: "You cannot book jobs at the moment",
  booking_closed: "Booking is paused by the administrator",
  no_delivery_time: "Set your delivery time before booking",
  no_rate: "You need an approved rate before booking",
  job_limit: "You already have two active jobs",
};

export type BookingOffer = { orderId: string; rateId: string; rateKesCents: number };

/** Why this seller cannot book right now, or null. Reads only. */
export async function bookingBlocker(tx: Pick<Tx, "get" | "query">, sellerId: string): Promise<BookingBlocker | null> {
  const seller = await tx.get(`sellers/${sellerId}`);
  if (!seller || seller.status !== "active") return "suspended";
  const settings = await tx.get("settings/marketplace");
  if (!settings?.bookingOpen) return "booking_closed";
  if (seller.deliveryMinutes == null) return "no_delivery_time";
  const rates = await tx.query({ collection: "sellerRates", where: [["sellerId", sellerId], ["status", "approved"]], limit: 1 });
  if (rates.length === 0) return "no_rate";
  const active = await tx.query({ collection: "orders", where: [["assignedSellerId", sellerId], ["status", "assigned"]] });
  return active.length >= MAX_ACTIVE_JOBS_PER_SELLER ? "job_limit" : null;
}

/**
 * Whether one order may be taken by this seller, and at which rate. The single
 * definition used both to list the pool and to book.
 */
async function offerFor(tx: Pick<Tx, "get" | "query">, sellerId: string, orderId: string, order: Doc, now: number): Promise<BookingOffer | null> {
  if (order.status !== "available" || !order.accessBasis) return null;
  if (order.buyerId === sellerId) return null;
  if (ms(order.buyerDeadlineAt) < now + (MIN_DELIVERY_MINUTES + HANDOVER_MINUTES) * MINUTE) return null;
  const rates = await tx.query({
    collection: "sellerRates",
    where: [["sellerId", sellerId], ["serviceTypeId", order.serviceTypeId as string], ["status", "approved"]],
    limit: 1,
  });
  if (rates.length === 0) return null;
  // A job taken back from this checker goes to somebody else.
  const earlier = await tx.query({ collection: "assignments", where: [["orderId", orderId], ["sellerId", sellerId]], limit: 1 });
  if (earlier.length > 0) return null;
  // The file must be openable once it is theirs.
  const docs = (await tx.query({ collection: "documents", where: [["orderId", orderId]] })).filter((d) => !d.data.deletedAt);
  if (docs.length === 0 || docs.some((d) => d.data.scanStatus !== "clean")) return null;
  const rate = rates[0]!;
  return { orderId, rateId: rate.path.split("/")[1]!, rateKesCents: rate.data.rateKesCents as number };
}

/** The open files this seller could book now. Says nothing about the seller's own state. */
export async function listBookable(deps: Deps, sellerId: string): Promise<BookingOffer[]> {
  const now = deps.now().getTime();
  const open = await deps.store.query({ collection: "orders", where: [["status", "available"]], orderBy: ["buyerDeadlineAt", "asc"], limit: 200 });
  const offers: BookingOffer[] = [];
  for (const o of open) {
    const offer = await offerFor(deps.store, sellerId, o.path.split("/")[1]!, o.data, now);
    if (offer) offers.push(offer);
  }
  return offers;
}

export async function bookOrder(
  deps: Deps,
  input: { sellerId: string; orderId: string; rateId: string; deliveryMinutes: number },
): Promise<string> {
  const { sellerId, orderId } = input;
  return deps.store.transaction(async (tx) => {
    const now = deps.now();
    const at = now.toISOString();

    // Firestore already retries a transaction whose query results changed. Writing
    // the seller's document as well makes two bookings by one checker conflict
    // directly, so the two-job limit does not depend on that alone.
    const seller = await tx.get(`sellers/${sellerId}`);
    const blocker = await bookingBlocker(tx, sellerId);
    if (blocker) throw new AppError("CONFLICT", BLOCKER_MESSAGE[blocker]);
    if (!Number.isInteger(input.deliveryMinutes) || input.deliveryMinutes < MIN_DELIVERY_MINUTES || input.deliveryMinutes > 10080) {
      throw new AppError("VALIDATION", "Choose when you will upload");
    }

    const order = await tx.get(`orders/${orderId}`);
    const offer = order ? await offerFor(tx, sellerId, orderId, order, now.getTime()) : null;
    // One answer for a missing, taken or ineligible order.
    if (!order || !offer) throw new AppError("CONFLICT", "This job is no longer available to you");
    if (offer.rateId !== input.rateId) {
      throw new AppError("CONFLICT", "Your rate for this check has changed. Review the job and confirm again");
    }
    const due = iso(now.getTime() + input.deliveryMinutes * MINUTE);
    if (ms(due) > ms(order.buyerDeadlineAt) - HANDOVER_MINUTES * MINUTE) {
      throw new AppError("VALIDATION", "That is too late for this deadline. Choose a shorter time");
    }

    const assignmentId = newId();
    tx.update(`sellers/${sellerId}`, { lastBookedAt: at, bookings: ((seller?.bookings as number) ?? 0) + 1 });
    transition(tx, orderId, order, "assigned", "Booked by a checker", { assignedSellerId: sellerId, uploadDueAt: due }, at, sellerId);
    tx.create(`assignments/${assignmentId}`, {
      orderId, sellerId, agreedRateKesCents: offer.rateKesCents, uploadDueAt: due,
      releasedAt: null, releaseReason: null, createdAt: at,
    });
    notify(tx, sellerId, "job.booked", `You booked ${ref(order.orderNumber)}`,
      `Upload the reports by ${nairobiTime(due)}. You will earn ${kes(offer.rateKesCents)} when they are delivered.`,
      `job-booked:${assignmentId}`, at);
    notify(tx, order.buyerId as string, "order.booked", `A checker is working on ${ref(order.orderNumber)}`,
      `Your deadline is ${nairobiTime(order.buyerDeadlineAt as string)}.`, `order-booked:${assignmentId}`, at);
    return due;
  });
}

// ---------------------------------------------------------------------------
// Deadlines
// ---------------------------------------------------------------------------
export type DeadlineOutcome =
  | "nothing" | "changed" | "reopened" | "cancelled" | "missed_cancelled"
  | "reopened+suspended" | "missed_cancelled+suspended";

/** Order ids whose upload or buyer deadline has passed. The scheduler calls this. */
export async function dueDeadlines(deps: Deps, limit = 100): Promise<string[]> {
  const now = deps.now().getTime();
  const ids = new Set<string>();
  const assigned = await deps.store.query({ collection: "orders", where: [["status", "assigned"]], orderBy: ["uploadDueAt", "asc"], limit });
  for (const o of assigned) {
    // Reports handed in but still waiting for the security check expire with the buyer's deadline.
    const due = o.data.reportsSubmittedAt ? ms(o.data.buyerDeadlineAt) : ms(o.data.uploadDueAt);
    if (due <= now) ids.add(o.path.split("/")[1]!);
  }
  const reviewing = await deps.store.query({ collection: "orders", where: [["status", "delivered"]], orderBy: ["reviewEndsAt", "asc"], limit });
  for (const o of reviewing) if (ms(o.data.reviewEndsAt) <= now) ids.add(o.path.split("/")[1]!);
  // A complaint the checker did not answer in time goes to the administrator.
  const unanswered = await deps.store.query({ collection: "claims", where: [["status", "open"]], orderBy: ["openedAt", "asc"], limit });
  for (const c of unanswered) if (!c.data.sellerAction && c.data.orderId && ms(c.data.sellerResponseDueAt) <= now) ids.add(c.data.orderId as string);
  const open = await deps.store.query({ collection: "orders", where: [["status", "available"]], orderBy: ["buyerDeadlineAt", "asc"], limit });
  for (const o of open) if (ms(o.data.buyerDeadlineAt) <= now) ids.add(o.path.split("/")[1]!);
  return [...ids].slice(0, limit);
}

/**
 * Handles one order whose deadline may have passed: a missed upload reopens the
 * order for another checker (or cancels it with credit when the buyer's deadline
 * is gone too), an unclaimed expired order is cancelled with credit, and a
 * checker with three misses in one Nairobi day is suspended.
 */
export async function processOrderDeadline(deps: Deps, orderId: string): Promise<DeadlineOutcome> {
  return deps.store.transaction(async (tx) => {
    const now = deps.now();
    const at = now.toISOString();
    const order = await tx.get(`orders/${orderId}`);
    if (!order) return "nothing";

    const sellerId = (order.assignedSellerId as string | null) ?? null;
    const sellerDoc = sellerId ? await tx.get(`sellers/${sellerId}`) : null;
    const payments = await tx.query({ collection: "payments", where: [["orderId", orderId], ["status", "pending"]], limit: 1 });
    const waiting = payments.length > 0;
    const active = await tx.query({ collection: "assignments", where: [["orderId", orderId], ["releasedAt", null]] });

    const buyerGone = ms(order.buyerDeadlineAt) <= now.getTime();
    let outcome: "reopened" | "cancelled" | "missed_cancelled";
    let missedDue: string | null = null;
    if (order.status === "assigned" && order.reportsSubmittedAt) {
      // Handed in on time but not cleared before the buyer's deadline: cancelled, with credit.
      if (!buyerGone || waiting) return "nothing";
      outcome = "cancelled";
    } else if (order.status === "assigned" && ms(order.uploadDueAt) <= now.getTime()) {
      missedDue = order.uploadDueAt as string;
      outcome = buyerGone && !waiting ? "missed_cancelled" : "reopened";
    } else if (order.status === "available" && buyerGone && !waiting) {
      outcome = "cancelled";
    } else {
      return "nothing";
    }

    // How many deadlines this checker has missed on that day, counting this one.
    let misses = 0;
    if (missedDue && sellerId) {
      const past = await tx.query({ collection: "assignments", where: [["sellerId", sellerId], ["releaseReason", "missed_deadline"]] });
      const day = nairobiDay(missedDue);
      misses = 1 + past.filter((a) => nairobiDay(a.data.uploadDueAt as string) === day).length;
    }

    const cancel =
      outcome === "reopened"
        ? null
        : await prepareCancel(tx, orderId, order, "No report was delivered before the deadline", at, null, { releaseActiveAssignment: false });

    // ---- writes ----
    for (const a of active) {
      tx.update(a.path, { releasedAt: at, releaseReason: missedDue ? "missed_deadline" : "order_cancelled" });
    }
    let credited = 0;
    if (outcome === "reopened") {
      transition(tx, orderId, order, "available", "Upload deadline missed", { assignedSellerId: null, uploadDueAt: null }, at, null);
      if (!buyerGone) {
        notify(tx, order.buyerId as string, "order.reopened", `${ref(order.orderNumber)} is waiting for another checker`,
          `The previous checker is no longer working on it. Your deadline is unchanged: ${nairobiTime(order.buyerDeadlineAt as string)}.`,
          `order-reopened:${active[0]?.path ?? orderId}`, at);
      }
    } else {
      cancel!.apply();
      credited = cancel!.credited;
      notify(tx, order.buyerId as string, "order.cancelled", `${ref(order.orderNumber)} was cancelled`,
        `No report was delivered before the deadline. ${credited > 0 ? `${kes(credited)} was added to your website credit.` : "Nothing is owed for it."}`,
        `order-deadline-cancelled:${orderId}`, at);
      if (order.reportsSubmittedAt) {
        notifyAdmins(tx, "report.expired", `Reports for ${ref(order.orderNumber)} were not cleared in time`,
          "They were handed in on time but did not pass the security check before the buyer's deadline. The order was cancelled. Review the checker's payment.",
          `reports-expired:${orderId}`, at);
      }
      notifyAdmins(tx, "order.cancelled", `${ref(order.orderNumber)} was not delivered in time`,
        `It was cancelled at its deadline${credited > 0 ? ` and ${kes(credited)} was credited to the buyer.` : "."}`,
        `order-deadline-cancelled:${orderId}`, at);
    }

    let suspended = false;
    if (missedDue && sellerId && misses >= MISSED_DEADLINE_LIMIT && sellerDoc?.status === "active") {
      suspended = true;
      const day = nairobiDay(missedDue);
      tx.update(`sellers/${sellerId}`, {
        status: "suspended", suspendedAt: at,
        suspensionReason: `Missed ${misses} upload deadlines on ${day}.`,
      });
      writeAudit(tx, {
        actorId: null, action: "seller.suspended_automatically", entityType: "seller_profiles", entityId: sellerId,
        details: { missed: misses, day }, at,
      });
      notify(tx, sellerId, "account.suspended", "Your checker account is suspended",
        `You missed ${misses} upload deadlines in one day. Contact the administrator.`, `auto-suspended:${sellerId}:${orderId}`, at);
      notifyAdmins(tx, "seller.suspended", "A checker was suspended automatically",
        `They missed ${misses} upload deadlines in one day.`, `auto-suspended:${sellerId}:${orderId}`, at);
    }
    return (suspended ? `${outcome}+suspended` : outcome) as DeadlineOutcome;
  });
}
