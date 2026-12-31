// The administrator's order controls and lists on the Store: pausing booking, taking an
// order back from a checker, and the order, assignment and document lists of the admin
// pages. Ports of admin_set_booking, admin_release_order and the admin queries.

import { AppError } from "@/lib/errors";
import { writeAudit } from "@/lib/store/audit";
import type { Doc, Found, Store } from "@/lib/store/types";

import { ms, nairobiTime, notify, ref, transition, type Deps } from "./engine";

const idOf = (path: string) => path.split("/").at(-1)!;

export async function setBooking(deps: Deps, input: { adminId: string; open: boolean }): Promise<void> {
  const at = deps.now().toISOString();
  await deps.store.transaction(async (tx) => {
    const current = await tx.get("settings/marketplace");
    if (current?.bookingOpen === input.open) return;
    tx.set("settings/marketplace", { ...(current ?? {}), bookingOpen: input.open, updatedAt: at, updatedBy: input.adminId });
    writeAudit(tx, {
      actorId: input.adminId, action: input.open ? "booking.opened" : "booking.paused", entityType: "marketplace_settings", entityId: "marketplace", details: {}, at,
    });
  });
}

/** Takes an order back from the checker who holds it, so another can book it. */
export async function adminReleaseOrder(deps: Deps, input: { adminId: string; orderId: string; note: string }): Promise<void> {
  const note = input.note.trim();
  if (!note) throw new AppError("VALIDATION", "Write a note explaining why");
  if (note.length > 500) throw new AppError("VALIDATION", "Use 500 characters or fewer");
  await deps.store.transaction(async (tx) => {
    const now = deps.now();
    const at = now.toISOString();
    const order = await tx.get(`orders/${input.orderId}`);
    if (!order) throw new AppError("NOT_FOUND", "Order not found");
    const sellerId = (order.assignedSellerId as string | null) ?? null;
    if (order.status !== "assigned" || !sellerId) throw new AppError("CONFLICT", "No checker is working on this order");
    if (ms(order.uploadDueAt) <= now.getTime() && !order.reportsSubmittedAt) {
      throw new AppError("CONFLICT", "The upload time has passed, so this will be recorded as a missed deadline");
    }
    const active = await tx.query({ collection: "assignments", where: [["orderId", input.orderId], ["releasedAt", null]] });
    for (const a of active) tx.update(a.path, { releasedAt: at, releaseReason: "admin_action" });
    transition(tx, input.orderId, order, "available", "Released by the administrator", { assignedSellerId: null, uploadDueAt: null, reportsSubmittedAt: null }, at, input.adminId);
    notify(tx, sellerId, "job.released", `${ref(order.orderNumber)} was taken back`, "The administrator released this order. You no longer need to upload reports for it.", `job-released:${active[0]?.path ?? input.orderId}:${at}`, at);
    if (ms(order.buyerDeadlineAt) > now.getTime()) {
      notify(tx, order.buyerId as string, "order.reopened", `${ref(order.orderNumber)} is waiting for another checker`,
        `The previous checker is no longer working on it. Your deadline is unchanged: ${nairobiTime(order.buyerDeadlineAt as string)}.`, `order-reopened:${active[0]?.path ?? input.orderId}:${at}`, at);
    }
    writeAudit(tx, { actorId: input.adminId, action: "order.released_by_admin", entityType: "orders", entityId: input.orderId, details: { sellerId, note }, at });
  });
}

export async function getBookingControls(store: Store) {
  const [settings, beat] = await Promise.all([store.get("settings/marketplace"), store.get("jobRuns/deadlines")]);
  return {
    open: settings?.bookingOpen === true,
    deadlineJob: beat ? { ran_at: (beat.ranAt as string) ?? "", failures: (beat.failures as number) ?? 0 } : null,
  };
}

async function names(store: Store, ids: string[]) {
  const unique = [...new Set(ids.filter(Boolean))];
  const docs = await Promise.all(unique.map((id) => store.get(`users/${id}`)));
  return new Map(unique.map((id, i) => [id, (docs[i]?.fullName as string | undefined) ?? ""]));
}

export async function listOrderAssignments(store: Store, orderId: string) {
  const rows = await store.query({ collection: "assignments", where: [["orderId", orderId]], orderBy: ["createdAt", "desc"], limit: 50 });
  const people = await names(store, rows.map((r) => r.data.sellerId as string));
  return rows.map((r) => ({
    id: idOf(r.path), seller_id: r.data.sellerId as string, agreed_rate_kes_cents: r.data.agreedRateKesCents as number, assigned_at: r.data.createdAt as string,
    upload_due_at: r.data.uploadDueAt as string, released_at: (r.data.releasedAt as string | null) ?? null, release_reason: (r.data.releaseReason as string | null) ?? null,
    seller: { full_name: people.get(r.data.sellerId as string) ?? "" },
  }));
}

export async function listSellerAssignments(store: Store, sellerId: string, limit = 20) {
  const rows = await store.query({ collection: "assignments", where: [["sellerId", sellerId]], orderBy: ["createdAt", "desc"], limit });
  const orders = await Promise.all(rows.map((r) => store.get(`orders/${r.data.orderId as string}`)));
  return rows.map((r, i) => ({
    id: idOf(r.path), order_id: r.data.orderId as string, assigned_at: r.data.createdAt as string, upload_due_at: r.data.uploadDueAt as string,
    released_at: (r.data.releasedAt as string | null) ?? null, release_reason: (r.data.releaseReason as string | null) ?? null,
    orders: { order_number: (orders[i]?.orderNumber as number) ?? 0, status: (orders[i]?.status as string) ?? "" },
  }));
}

export async function countMissedDeadlines(store: Store, sellerId: string) {
  return (await store.query({ collection: "assignments", where: [["sellerId", sellerId], ["releaseReason", "missed_deadline"]], limit: 1000 })).length;
}

export async function listOrderDocuments(store: Store, orderId: string) {
  const rows = (await store.query({ collection: "documents", where: [["orderId", orderId]], limit: 40 })).filter((d) => !d.data.deletedAt);
  return rows
    .sort((a, b) => String(a.data.createdAt).localeCompare(String(b.data.createdAt)))
    .slice(0, 20)
    .map((d) => ({
      id: idOf(d.path), original_filename: d.data.originalFilename as string, size_bytes: d.data.sizeBytes as number, scan_status: d.data.scanStatus as string,
      scanned_at: (d.data.scannedAt as string | null) ?? null, created_at: d.data.createdAt as string,
    }));
}

/** Any order's file, for the administrator. */
export async function findOrderDocument(store: Store, orderId: string, documentId: string) {
  const d = await store.get(`documents/${documentId}`);
  if (!d || d.orderId !== orderId || d.deletedAt || !d.storagePath) return null;
  const order = await store.get(`orders/${orderId}`);
  if (!order) return null;
  return {
    storage_path: d.storagePath as string, original_filename: d.originalFilename as string, scan_status: d.scanStatus as string,
    orders: { order_number: order.orderNumber as number },
  };
}

const allRow = async (store: Store, f: Found, caches: { types: Map<string, string>; people: Map<string, string> }) => {
  const o: Doc = f.data;
  const typeId = o.serviceTypeId as string;
  if (!caches.types.has(typeId)) caches.types.set(typeId, ((await store.get(`serviceTypes/${typeId}`))?.name as string) ?? "");
  const c = (o.charge ?? null) as Doc | null;
  return {
    id: idOf(f.path), order_number: o.orderNumber as number, status: o.status as string, buyer_deadline_at: o.buyerDeadlineAt as string, created_at: o.createdAt as string,
    service_types: { name: caches.types.get(typeId)! },
    buyer: { full_name: caches.people.get(o.buyerId as string) ?? "" },
    seller: o.assignedSellerId ? { full_name: caches.people.get(o.assignedSellerId as string) ?? "" } : null,
    order_charges: c ? { price_kes_cents: c.priceKesCents as number } : null,
  };
};

export async function listAllOrders(store: Store, limit = 50) {
  const found = await store.query({ collection: "orders", orderBy: ["createdAt", "desc"], limit });
  const people = await names(store, found.flatMap((f) => [f.data.buyerId as string, (f.data.assignedSellerId as string | null) ?? ""]));
  const caches = { types: new Map<string, string>(), people };
  const rows = [];
  for (const f of found) rows.push(await allRow(store, f, caches));
  return rows;
}

export async function countOrdersWithStatus(store: Store, status: string) {
  return (await store.query({ collection: "orders", where: [["status", status]], limit: 1000 })).length;
}
