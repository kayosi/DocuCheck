// Read side of the order flow on the Store. Each function returns the same shape
// as the Supabase query it stands in for (src/features/*/queries.ts), so the
// existing pages need no changes. Shapes are checked by tests/unit/orders-views.test.ts.
//
// Collections: orders, assignments, sellers, serviceTypes, buyerPrices,
// paymentMethods, payments, settings (see engine.ts).

import type { Doc, Found, Store } from "@/lib/store/types";

import { bookingBlocker, HANDOVER_MINUTES, listBookable, nairobiDay, type Deps } from "./engine";

const id = (found: Found) => found.path.split("/").at(-1)!;
const MINUTE = 60_000;

type Service = { name: string; description: string; required_report_kinds: string[]; is_active: boolean };

async function services(store: Store, ids: string[]): Promise<Map<string, Service>> {
  const map = new Map<string, Service>();
  for (const serviceId of new Set(ids)) {
    const doc = await store.get(`serviceTypes/${serviceId}`);
    if (doc) {
      map.set(serviceId, {
        name: doc.name as string,
        description: (doc.description as string) ?? "",
        required_report_kinds: (doc.requiredReportKinds as string[]) ?? [],
        is_active: doc.isActive === true,
      });
    }
  }
  return map;
}

const chargeView = (charge: Doc | null | undefined) =>
  charge
    ? {
        price_kes_cents: charge.priceKesCents as number,
        price_usdt: charge.priceUsdt as string,
        kes_per_usdt: Number(charge.kesPerUsdt),
        credit_applied_kes_cents: (charge.creditAppliedKesCents as number) ?? 0,
        settled_at: (charge.settledAt as string | null) ?? null,
        voided_at: (charge.voidedAt as string | null) ?? null,
        payment_due_at: (charge.paymentDueAt as string | null) ?? null,
      }
    : null;

// ---------------------------------------------------------------------------
// Catalogue and prices (the new-order page)
// ---------------------------------------------------------------------------
export async function listCheckTypes(store: Store, options?: { activeOnly?: boolean }) {
  const found = await store.query({
    collection: "serviceTypes",
    where: options?.activeOnly ? [["isActive", true]] : [],
    limit: 100,
  });
  return found
    .map((f) => ({
      id: id(f),
      name: f.data.name as string,
      description: (f.data.description as string) ?? "",
      required_report_kinds: (f.data.requiredReportKinds as string[]) ?? [],
      is_active: f.data.isActive === true,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function listCurrentPrices(store: Store) {
  const found = await store.query({ collection: "buyerPrices", where: [["retired", false]], limit: 500 });
  const names = await services(store, found.map((f) => f.data.serviceTypeId as string));
  return found
    .map((f) => ({
      id: id(f),
      service_type_id: f.data.serviceTypeId as string,
      turnaround_minutes: f.data.turnaroundMinutes as number,
      price_kes_cents: f.data.priceKesCents as number,
      service_types: names.has(f.data.serviceTypeId as string)
        ? { name: names.get(f.data.serviceTypeId as string)!.name }
        : null,
    }))
    .sort((a, b) => a.turnaround_minutes - b.turnaround_minutes);
}

export async function getCurrentExchangeRate(store: Store) {
  const rate = await store.get("settings/exchangeRate");
  return rate
    ? { id: rate.id as number, kes_per_usdt: Number(rate.kesPerUsdt), created_at: (rate.createdAt as string) ?? "" }
    : null;
}

export async function listPaymentMethods(store: Store) {
  const found = await store.query({ collection: "paymentMethods", where: [["retired", false]], limit: 10 });
  return found
    .map((f) => ({
      id: id(f),
      currency: f.data.currency as string,
      name: f.data.name as string,
      receiver: f.data.receiver as string,
      instructions: (f.data.instructions as string) ?? "",
      provider: (f.data.provider as string) ?? "manual",
      created_at: (f.data.createdAt as string) ?? "",
    }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

// ---------------------------------------------------------------------------
// Buyer
// ---------------------------------------------------------------------------
const OPEN = new Set(["awaiting_payment", "available", "assigned", "delivered"]);
const PAST = new Set(["completed", "cancelled"]);

async function buyerRow(store: Store, found: Found, names: Map<string, Service>) {
  const o = found.data;
  return {
    id: id(found),
    order_number: o.orderNumber as number,
    status: o.status as string,
    buyer_deadline_at: o.buyerDeadlineAt as string,
    created_at: o.createdAt as string,
    service_types: names.has(o.serviceTypeId as string) ? { name: names.get(o.serviceTypeId as string)!.name } : null,
    order_charges: o.charge
      ? { price_kes_cents: (o.charge as Doc).priceKesCents as number, price_usdt: (o.charge as Doc).priceUsdt as string }
      : null,
  };
}

export async function listBuyerOrders(store: Store, buyerId: string, limit = 50) {
  const found = await store.query({
    collection: "orders", where: [["buyerId", buyerId]], orderBy: ["createdAt", "desc"], limit,
  });
  const names = await services(store, found.map((f) => f.data.serviceTypeId as string));
  return Promise.all(found.map((f) => buyerRow(store, f, names)));
}

/** Newest first. The view is filtered here, from the buyer's latest 500 orders. */
export async function pageBuyerOrders(store: Store, buyerId: string, view: "all" | "open" | "past", page: number, pageSize = 20) {
  const found = await store.query({
    collection: "orders", where: [["buyerId", buyerId]], orderBy: ["orderNumber", "desc"], limit: 500,
  });
  const wanted = found.filter((f) => view === "all" || (view === "open" ? OPEN : PAST).has(f.data.status as string));
  const from = (page - 1) * pageSize;
  const slice = wanted.slice(from, from + pageSize + 1);
  const names = await services(store, slice.map((f) => f.data.serviceTypeId as string));
  const rows = await Promise.all(slice.map((f) => buyerRow(store, f, names)));
  return { orders: rows.slice(0, pageSize), hasOlder: rows.length > pageSize };
}

/** Everything a buyer may see about one of their orders, or null if it is not theirs. */
export async function getBuyerOrder(store: Store, buyerId: string, orderId: string) {
  const o = await store.get(`orders/${orderId}`);
  if (!o || o.buyerId !== buyerId) return null;
  const names = await services(store, [o.serviceTypeId as string]);
  const service = names.get(o.serviceTypeId as string);
  const payments = await store.query({ collection: "payments", where: [["orderId", orderId]] });
  return {
    id: orderId,
    order_number: o.orderNumber as number,
    status: o.status as string,
    buyer_deadline_at: o.buyerDeadlineAt as string,
    turnaround_minutes: o.turnaroundMinutes as number,
    created_at: o.createdAt as string,
    requires_screenshot: o.requiresScreenshot === true,
    evidence_note: (o.evidenceNote as string) ?? "",
    cancelled_at: (o.cancelledAt as string | null) ?? null,
    cancellation_reason: (o.cancellationReason as string | null) ?? null,
    delivered_at: (o.deliveredAt as string | null) ?? null,
    review_ends_at: (o.reviewEndsAt as string | null) ?? null,
    completed_at: (o.completedAt as string | null) ?? null,
    service_types: service ? { name: service.name, required_report_kinds: service.required_report_kinds } : null,
    order_charges: chargeView(o.charge as Doc | null),
    payments: payments.map((p) => ({ status: p.data.status as string })),
  };
}

export async function getOrderTimeline(store: Store, orderId: string) {
  const history = await store.query({ collection: `orders/${orderId}/history`, orderBy: ["at", "asc"], limit: 200 });
  return history.map((h) => ({ created_at: h.data.at as string, to_status: h.data.to as string }));
}

export async function countOpenBuyerOrders(store: Store, buyerId: string) {
  const found = await store.query({ collection: "orders", where: [["buyerId", buyerId]], limit: 500 });
  return found.filter((f) => OPEN.has(f.data.status as string)).length;
}

export async function countActiveSellerJobs(store: Store, sellerId: string) {
  return (await store.query({ collection: "orders", where: [["assignedSellerId", sellerId], ["status", "assigned"]] })).length;
}

// ---------------------------------------------------------------------------
// Checker. Nothing here returns a buyer, a buyer price or a file name.
// ---------------------------------------------------------------------------
export async function getBookingStatus(deps: Deps, sellerId: string) {
  const seller = await deps.store.get(`sellers/${sellerId}`);
  const today = nairobiDay(deps.now().toISOString());
  const missed = await deps.store.query({ collection: "assignments", where: [["sellerId", sellerId], ["releaseReason", "missed_deadline"]] });
  return {
    blocker: await bookingBlocker(deps.store, sellerId),
    activeJobs: await countActiveSellerJobs(deps.store, sellerId),
    deliveryMinutes: (seller?.deliveryMinutes as number | null | undefined) ?? null,
    missedToday: missed.filter((a) => nairobiDay(a.data.uploadDueAt as string) === today).length,
  };
}

export async function listOpenJobs(deps: Deps, sellerId: string) {
  if ((await bookingBlocker(deps.store, sellerId)) !== null) return [];
  const offers = await listBookable(deps, sellerId);
  const rows = [];
  for (const offer of offers.slice(0, 100)) {
    const o = (await deps.store.get(`orders/${offer.orderId}`))!;
    const service = (await services(deps.store, [o.serviceTypeId as string])).get(o.serviceTypeId as string);
    rows.push({
      order_id: offer.orderId,
      order_number: o.orderNumber as number,
      service_name: service?.name ?? "",
      required_reports: service?.required_report_kinds ?? [],
      requires_screenshot: o.requiresScreenshot === true,
      buyer_deadline_at: o.buyerDeadlineAt as string,
      latest_upload_at: new Date(new Date(o.buyerDeadlineAt as string).getTime() - HANDOVER_MINUTES * MINUTE).toISOString(),
      rate_id: offer.rateId,
      rate_kes_cents: offer.rateKesCents,
    });
  }
  return rows.sort((a, b) => a.buyer_deadline_at.localeCompare(b.buyer_deadline_at) || a.order_number - b.order_number);
}

/** The checker's own jobs. A job taken back shows nothing about the order beyond its number and check. */
export async function listOwnJobs(deps: Deps, sellerId: string, orderId?: string) {
  const seller = await deps.store.get(`sellers/${sellerId}`);
  const working = seller?.status === "active";
  const found = await deps.store.query({
    collection: "assignments",
    where: orderId ? [["sellerId", sellerId], ["orderId", orderId]] : [["sellerId", sellerId]],
    limit: 200,
  });
  const rows = [];
  for (const a of found) {
    const o = await deps.store.get(`orders/${a.data.orderId as string}`);
    if (!o) continue;
    const service = (await services(deps.store, [o.serviceTypeId as string])).get(o.serviceTypeId as string);
    const held = a.data.releasedAt === null;
    rows.push({
      assignment_id: id(a),
      order_id: a.data.orderId as string,
      order_number: o.orderNumber as number,
      service_name: service?.name ?? "",
      required_reports: service?.required_report_kinds ?? [],
      requires_screenshot: o.requiresScreenshot === true,
      evidence_note: held && working && (o.status === "assigned" || o.status === "delivered") ? (o.evidenceNote as string) : null,
      rate_kes_cents: a.data.agreedRateKesCents as number,
      assigned_at: a.data.createdAt as string,
      upload_due_at: a.data.uploadDueAt as string,
      released_at: (a.data.releasedAt as string | null) ?? null,
      release_reason: (a.data.releaseReason as string | null) ?? null,
      order_status: held ? (o.status as string) : null,
      buyer_deadline_at: held ? (o.buyerDeadlineAt as string) : null,
      delivered_at: held ? ((o.deliveredAt as string | null) ?? null) : null,
      // Not built yet (phase 16): reports and claims.
      claim_status: null,
      completed_at: held ? ((o.completedAt as string | null) ?? null) : null,
      reports_submitted_at: null,
      review_ends_at: held ? ((o.reviewEndsAt as string | null) ?? null) : null,
      _active: held && o.status === "assigned",
    });
  }
  rows.sort((a, b) => Number(b._active) - Number(a._active)
    || (a._active && b._active ? a.upload_due_at.localeCompare(b.upload_due_at) : 0)
    || b.assigned_at.localeCompare(a.assigned_at));
  return rows.slice(0, 50).map(({ _active, ...row }) => (void _active, row));
}

/** The files of a job, only while this checker holds it on time and the file is clean. */
export async function listJobDocuments(deps: Deps, sellerId: string, orderId: string) {
  const [seller, o] = await Promise.all([deps.store.get(`sellers/${sellerId}`), deps.store.get(`orders/${orderId}`)]);
  if (!seller || seller.status !== "active" || !o || o.assignedSellerId !== sellerId) return [];
  const live = o.status === "delivered" || (o.status === "assigned" && new Date(o.uploadDueAt as string).getTime() > deps.now().getTime());
  if (!live) return [];
  const docs = await deps.store.query({ collection: "documents", where: [["orderId", orderId]] });
  return docs
    .filter((d) => !d.data.deletedAt && d.data.scanStatus === "clean")
    .sort((a, b) => (a.data.createdAt as string).localeCompare(b.data.createdAt as string))
    .map((d) => ({
      document_id: id(d),
      order_number: o.orderNumber as number,
      mime_type: d.data.mimeType as string,
      size_bytes: d.data.sizeBytes as number,
      storage_path: d.data.storagePath as string,
    }));
}

/** A buyer's own document on one of their orders. */
export async function findBuyerDocument(store: Store, buyerId: string, orderId: string, documentId: string) {
  const [order, doc] = await Promise.all([store.get(`orders/${orderId}`), store.get(`documents/${documentId}`)]);
  if (!order || order.buyerId !== buyerId || !doc || doc.orderId !== orderId || doc.deletedAt) return null;
  return {
    storage_path: doc.storagePath as string,
    original_filename: doc.originalFilename as string,
    scan_status: doc.scanStatus as string,
    orders: { order_number: order.orderNumber as number },
  };
}

export async function listBuyerDocuments(store: Store, buyerId: string, orderId: string) {
  const order = await store.get(`orders/${orderId}`);
  if (!order || order.buyerId !== buyerId) return [];
  const docs = await store.query({ collection: "documents", where: [["orderId", orderId]] });
  return docs
    .filter((d) => !d.data.deletedAt)
    .sort((a, b) => (a.data.createdAt as string).localeCompare(b.data.createdAt as string))
    .map((d) => ({
      id: id(d),
      original_filename: d.data.originalFilename as string,
      size_bytes: d.data.sizeBytes as number,
      scan_status: d.data.scanStatus as string,
      created_at: d.data.createdAt as string,
    }));
}

