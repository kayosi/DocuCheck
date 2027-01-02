import "server-only";




export type OpenJob = Awaited<ReturnType<typeof listOpenJobs>>[number];

export type Job = Awaited<ReturnType<typeof listOwnJobs>>[number];

export async function listOrderQueue(): Promise<{ buyer_deadline_at: string; buyer_name: string; document_scan: string; free_checkers: number; order_id: string; order_number: number; payment_pending: boolean; reports_submitted: boolean; seller_id: string; seller_name: string; service_name: string; status: import("@/lib/db-types").Database["public"]["Enums"]["order_status"]; upload_due_at: string; }[]> {
  const [{ adminOrderQueue }, { orderDeps }, { requireRole }] = await Promise.all([
    import("@/features/orders-firebase/reports"),
    import("@/features/orders-firebase/runtime"),
    import("@/features/auth/session"),
  ]);
  await requireRole("admin");
  return (await adminOrderQueue(orderDeps().store)) as never;
}

export type QueueOrder = Awaited<ReturnType<typeof listOrderQueue>>[number];

export const ASSIGNMENT_LIMIT = 20;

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
export async function getBookingStatus(): Promise<{ blocker: import("./rules").BookingBlocker | null; activeJobs: number; deliveryMinutes: number | null; missedToday: number; }> {
  const { views, orderDeps } = await fb();
  return (await views.getBookingStatus(orderDeps(), await sellerId())) as never;
}
export async function listOpenJobs(): Promise<{ buyer_deadline_at: string; latest_upload_at: string; order_id: string; order_number: number; rate_id: string; rate_kes_cents: number; required_reports: string[]; requires_screenshot: boolean; service_name: string; }[]> {
  const { views, orderDeps } = await fb();
  return (await views.listOpenJobs(orderDeps(), await sellerId())) as never;
}
export async function listOwnJobs(...args: [orderId?: string | undefined]): Promise<{ assigned_at: string; assignment_id: string; buyer_deadline_at: string; claim_status: import("@/lib/db-types").Database["public"]["Enums"]["claim_status"]; completed_at: string; delivered_at: string; evidence_note: string; order_id: string; order_number: number; order_status: import("@/lib/db-types").Database["public"]["Enums"]["order_status"]; rate_kes_cents: number; release_reason: import("@/lib/db-types").Database["public"]["Enums"]["release_reason"]; released_at: string; reports_submitted_at: string; required_reports: string[]; requires_screenshot: boolean; review_ends_at: string; service_name: string; upload_due_at: string; }[]> {
  const { views, orderDeps } = await fb();
  return (await views.listOwnJobs(orderDeps(), await sellerId(), args[0])) as never;
}
export async function listJobDocuments(...args: [orderId: string]): Promise<{ document_id: string; mime_type: string; order_number: number; size_bytes: number; storage_path: string; }[]> {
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

export async function getBookingControls(): Promise<{ open: boolean; deadlineJob: { ran_at: string; failures: number; } | null; }> {
  const { store, admin } = await adminStore();
  return (await admin.getBookingControls(store)) as never;
}
export async function listOrderAssignments(...args: [orderId: string]): Promise<{ id: string; seller_id: string; agreed_rate_kes_cents: number; assigned_at: string; upload_due_at: string; released_at: string | null; release_reason: "missed_deadline" | "seller_withdrew" | "order_cancelled" | "admin_action" | "seller_suspended" | null; seller: { full_name: string; }; }[]> {
  const { store, admin } = await adminStore();
  return (await admin.listOrderAssignments(store, args[0])) as never;
}
export async function listSellerAssignments(...args: [sellerId: string]): Promise<{ id: string; order_id: string; assigned_at: string; upload_due_at: string; released_at: string | null; release_reason: "missed_deadline" | "seller_withdrew" | "order_cancelled" | "admin_action" | "seller_suspended" | null; orders: { order_number: number; status: "cancelled" | "awaiting_payment" | "available" | "assigned" | "delivered" | "completed"; }; }[]> {
  const { store, admin } = await adminStore();
  return (await admin.listSellerAssignments(store, args[0], ASSIGNMENT_LIMIT)) as never;
}
export async function countMissedDeadlines(...args: [sellerId: string]): Promise<number> {
  const { store, admin } = await adminStore();
  return admin.countMissedDeadlines(store, args[0]);
}
export async function listOrderDocuments(...args: [orderId: string]): Promise<{ id: string; original_filename: string; size_bytes: number; scan_status: "pending" | "clean" | "infected" | "failed"; scanned_at: string | null; created_at: string; }[]> {
  const { store, admin } = await adminStore();
  return (await admin.listOrderDocuments(store, args[0])) as never;
}
export async function findOrderDocument(...args: [orderId: string, documentId: string]): Promise<{ storage_path: string; original_filename: string; scan_status: "pending" | "clean" | "infected" | "failed"; orders: { order_number: number; }; } | null> {
  const { store, admin } = await adminStore();
  return (await admin.findOrderDocument(store, args[0], args[1])) as never;
}
