import "server-only";



import { type OrderStatus } from "./status";

export const LIST_LIMIT = 50;
export const PAGE_SIZE = 20;

async function fb() {
  const [views, runtime] = await Promise.all([
    import("@/features/orders-firebase/views"),
    import("@/features/orders-firebase/runtime"),
  ]);
  return { views, ...runtime };
}

// With BACKEND=firebase these read Firestore and return the same shapes.
export async function listBuyerOrders(...args: [buyerId: string, limit?: number]): Promise<{ id: string; order_number: number; status: "cancelled" | "awaiting_payment" | "available" | "assigned" | "delivered" | "completed"; buyer_deadline_at: string; created_at: string; service_types: { name: string; }; order_charges: { price_kes_cents: number; price_usdt: number; } | null; }[]> {
  const { views, orderDeps } = await fb();
  return (await views.listBuyerOrders(orderDeps().store, args[0], args[1])) as never;
}
export async function pageBuyerOrders(...args: [buyerId: string, view: "open" | "all" | "past", page: number]): Promise<{ orders: { id: string; order_number: number; status: "cancelled" | "awaiting_payment" | "available" | "assigned" | "delivered" | "completed"; buyer_deadline_at: string; created_at: string; service_types: { name: string; }; order_charges: { price_kes_cents: number; price_usdt: number; } | null; }[]; hasOlder: boolean; }> {
  const { views, orderDeps } = await fb();
  return (await views.pageBuyerOrders(orderDeps().store, args[0], args[1], args[2], PAGE_SIZE)) as never;
}
export async function getBuyerOrder(...args: [buyerId: string, orderId: string]): Promise<{ id: string; order_number: number; status: "cancelled" | "awaiting_payment" | "available" | "assigned" | "delivered" | "completed"; buyer_deadline_at: string; turnaround_minutes: number | null; created_at: string; requires_screenshot: boolean; evidence_note: string; cancelled_at: string | null; cancellation_reason: string | null; delivered_at: string | null; review_ends_at: string | null; completed_at: string | null; service_types: { name: string; required_report_kinds: ("ai_report" | "similarity_report" | "screenshot")[]; }; order_charges: { price_kes_cents: number; price_usdt: number; kes_per_usdt: number; credit_applied_kes_cents: number; settled_at: string | null; voided_at: string | null; payment_due_at: string | null; } | null; payments: { status: "pending" | "verified" | "rejected" | "mismatch"; }[]; } | null> {
  const { views, orderDeps } = await fb();
  return (await views.getBuyerOrder(orderDeps().store, args[0], args[1])) as never;
}
export async function getOrderTimeline(...args: [orderId: string]): Promise<{ created_at: string; to_status: import("@/lib/db-types").Database["public"]["Enums"]["order_status"]; }[]> {
  const { views, orderDeps } = await fb();
  return (await views.getOrderTimeline(orderDeps().store, args[0])) as never;
}
export async function countOpenBuyerOrders(...args: [buyerId: string]): Promise<number> {
  const { views, orderDeps } = await fb();
  return (await views.countOpenBuyerOrders(orderDeps().store, args[0])) as never;
}
export async function countActiveSellerJobs(...args: [sellerId: string]): Promise<number> {
  const { views, orderDeps } = await fb();
  return (await views.countActiveSellerJobs(orderDeps().store, args[0])) as never;
}

async function adminOrders() {
  const [{ requireRole }, { orderDeps }, admin] = await Promise.all([
    import("@/features/auth/session"),
    import("@/features/orders-firebase/runtime"),
    import("@/features/orders-firebase/admin-orders"),
  ]);
  await requireRole("admin");
  return { store: orderDeps().store, admin };
}

export async function listAllOrders(limit = LIST_LIMIT): Promise<{ id: string; order_number: number; status: "cancelled" | "awaiting_payment" | "available" | "assigned" | "delivered" | "completed"; buyer_deadline_at: string; created_at: string; service_types: { name: string; }; buyer: { full_name: string; }; seller: { full_name: string; } | null; order_charges: { price_kes_cents: number; } | null; }[]> {
  const { store, admin } = await adminOrders();
  return (await admin.listAllOrders(store, limit)) as never;
}

export async function countOrdersWithStatus(status: OrderStatus): Promise<number> {
  const { store, admin } = await adminOrders();
  return admin.countOrdersWithStatus(store, status);
}
