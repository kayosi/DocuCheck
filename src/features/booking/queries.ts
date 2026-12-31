import "server-only";

import { backend } from "@/lib/backend";

import { unwrap, unwrapCount } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { toBlocker } from "./rules";

// Checkers learn about orders they do not hold only through the database
// functions, which return nothing about the buyer, the price or the file.

async function getBookingStatusSupabase() {
  const supabase = await createSupabaseServerClient();
  const rows = unwrap("load booking status", await supabase.rpc("seller_booking_status"));
  const row = rows[0];
  return {
    blocker: toBlocker(row?.blocker ?? null),
    activeJobs: row?.active_jobs ?? 0,
    deliveryMinutes: (row?.delivery_minutes ?? null) as number | null,
    missedToday: row?.missed_today ?? 0,
  };
}

async function listOpenJobsSupabase() {
  const supabase = await createSupabaseServerClient();
  return unwrap("list open jobs", await supabase.rpc("seller_open_jobs"));
}

export type OpenJob = Awaited<ReturnType<typeof listOpenJobs>>[number];

/** The signed-in checker's jobs: active ones first, then the newest. */
async function listOwnJobsSupabase(orderId?: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list own jobs",
    await supabase.rpc("seller_jobs", orderId ? { p_order_id: orderId } : {}),
  );
}

export type Job = Awaited<ReturnType<typeof listOwnJobs>>[number];

/**
 * The files of a job. The database returns them only while the signed-in checker
 * holds the order, on time, and the file has passed scanning. It never returns
 * the buyer's file name.
 */
async function listJobDocumentsSupabase(orderId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list job documents",
    await supabase.rpc("seller_job_documents", { p_order_id: orderId }),
  );
}

// ---------------------------------------------------------------------------
// Administrator
// ---------------------------------------------------------------------------

async function listOrderQueueSupabase() {
  const supabase = await createSupabaseServerClient();
  return unwrap("list order queue", await supabase.rpc("admin_order_queue"));
}

export async function listOrderQueue(): ReturnType<typeof listOrderQueueSupabase> {
  if (backend() !== "firebase") return listOrderQueueSupabase();
  const [{ adminOrderQueue }, { orderDeps }, { requireRole }] = await Promise.all([
    import("@/features/orders-firebase/reports"),
    import("@/features/orders-firebase/runtime"),
    import("@/features/auth/session"),
  ]);
  await requireRole("admin");
  return (await adminOrderQueue(orderDeps().store)) as never;
}

export type QueueOrder = Awaited<ReturnType<typeof listOrderQueue>>[number];

async function getBookingControlsSupabase() {
  const supabase = await createSupabaseServerClient();
  const [settings, job] = await Promise.all([
    supabase.from("marketplace_settings").select("booking_open").maybeSingle(),
    supabase
      .from("job_heartbeats")
      .select("ran_at, failures")
      .eq("job", "deadlines")
      .maybeSingle(),
  ]);
  return {
    open: unwrap("load booking setting", settings)?.booking_open ?? false,
    deadlineJob: unwrap("load deadline job", job),
  };
}

async function listOrderAssignmentsSupabase(orderId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list order assignments",
    await supabase
      .from("order_assignments")
      .select(
        `id, seller_id, agreed_rate_kes_cents, assigned_at, upload_due_at, released_at,
         release_reason, seller:profiles!order_assignments_seller_id_fkey ( full_name )`,
      )
      .eq("order_id", orderId)
      .order("assigned_at", { ascending: false })
      .limit(50),
  );
}

export const ASSIGNMENT_LIMIT = 20;

async function listSellerAssignmentsSupabase(sellerId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list checker assignments",
    await supabase
      .from("order_assignments")
      .select(
        `id, order_id, assigned_at, upload_due_at, released_at, release_reason,
         orders ( order_number, status )`,
      )
      .eq("seller_id", sellerId)
      .order("assigned_at", { ascending: false })
      .limit(ASSIGNMENT_LIMIT),
  );
}

async function countMissedDeadlinesSupabase(sellerId: string) {
  const supabase = await createSupabaseServerClient();
  const result = await supabase
    .from("order_assignments")
    .select("id", { count: "exact", head: true })
    .eq("seller_id", sellerId)
    .eq("release_reason", "missed_deadline");
  return unwrapCount("count missed deadlines", result);
}

async function listOrderDocumentsSupabase(orderId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list order documents",
    await supabase
      .from("documents")
      .select("id, original_filename, size_bytes, scan_status, scanned_at, created_at")
      .eq("order_id", orderId)
      .is("deleted_at", null)
      .order("created_at")
      .limit(20),
  );
}

/** Any order's file. Call only after requireRole("admin"). */
async function findOrderDocumentSupabase(orderId: string, documentId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "load order document",
    await supabase
      .from("documents")
      .select("storage_path, original_filename, scan_status, orders!inner ( order_number )")
      .eq("id", documentId)
      .eq("order_id", orderId)
      .is("deleted_at", null)
      .maybeSingle(),
  );
}

async function fb() {
  const [views, runtime] = await Promise.all([
    import("@/features/orders-firebase/views"),
    import("@/features/orders-firebase/runtime"),
  ]);
  return { views, ...runtime };
}

async function sellerId() {
  const { requireRole } = await import("@/features/auth/session");
  return (await requireRole("seller")).id;
}
export async function getBookingStatus(): ReturnType<typeof getBookingStatusSupabase> {
  if (backend() !== "firebase") return getBookingStatusSupabase();
  const { views, orderDeps } = await fb();
  return (await views.getBookingStatus(orderDeps(), await sellerId())) as never;
}
export async function listOpenJobs(): ReturnType<typeof listOpenJobsSupabase> {
  if (backend() !== "firebase") return listOpenJobsSupabase();
  const { views, orderDeps } = await fb();
  return (await views.listOpenJobs(orderDeps(), await sellerId())) as never;
}
export async function listOwnJobs(...args: Parameters<typeof listOwnJobsSupabase>): ReturnType<typeof listOwnJobsSupabase> {
  if (backend() !== "firebase") return listOwnJobsSupabase(...args);
  const { views, orderDeps } = await fb();
  return (await views.listOwnJobs(orderDeps(), await sellerId(), args[0])) as never;
}
export async function listJobDocuments(...args: Parameters<typeof listJobDocumentsSupabase>): ReturnType<typeof listJobDocumentsSupabase> {
  if (backend() !== "firebase") return listJobDocumentsSupabase(...args);
  const { views, orderDeps } = await fb();
  return (await views.listJobDocuments(orderDeps(), await sellerId(), args[0])) as never;
}

async function adminStore() {
  const [{ requireRole }, { orderDeps }, admin] = await Promise.all([
    import("@/features/auth/session"),
    import("@/features/orders-firebase/runtime"),
    import("@/features/orders-firebase/admin-orders"),
  ]);
  await requireRole("admin");
  return { store: orderDeps().store, admin };
}

export async function getBookingControls(): ReturnType<typeof getBookingControlsSupabase> {
  if (backend() !== "firebase") return getBookingControlsSupabase();
  const { store, admin } = await adminStore();
  return (await admin.getBookingControls(store)) as never;
}
export async function listOrderAssignments(...args: Parameters<typeof listOrderAssignmentsSupabase>): ReturnType<typeof listOrderAssignmentsSupabase> {
  if (backend() !== "firebase") return listOrderAssignmentsSupabase(...args);
  const { store, admin } = await adminStore();
  return (await admin.listOrderAssignments(store, args[0])) as never;
}
export async function listSellerAssignments(...args: Parameters<typeof listSellerAssignmentsSupabase>): ReturnType<typeof listSellerAssignmentsSupabase> {
  if (backend() !== "firebase") return listSellerAssignmentsSupabase(...args);
  const { store, admin } = await adminStore();
  return (await admin.listSellerAssignments(store, args[0], ASSIGNMENT_LIMIT)) as never;
}
export async function countMissedDeadlines(...args: Parameters<typeof countMissedDeadlinesSupabase>): ReturnType<typeof countMissedDeadlinesSupabase> {
  if (backend() !== "firebase") return countMissedDeadlinesSupabase(...args);
  const { store, admin } = await adminStore();
  return admin.countMissedDeadlines(store, args[0]);
}
export async function listOrderDocuments(...args: Parameters<typeof listOrderDocumentsSupabase>): ReturnType<typeof listOrderDocumentsSupabase> {
  if (backend() !== "firebase") return listOrderDocumentsSupabase(...args);
  const { store, admin } = await adminStore();
  return (await admin.listOrderDocuments(store, args[0])) as never;
}
export async function findOrderDocument(...args: Parameters<typeof findOrderDocumentSupabase>): ReturnType<typeof findOrderDocumentSupabase> {
  if (backend() !== "firebase") return findOrderDocumentSupabase(...args);
  const { store, admin } = await adminStore();
  return (await admin.findOrderDocument(store, args[0], args[1])) as never;
}
