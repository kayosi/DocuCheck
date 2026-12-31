import "server-only";

import { backend } from "@/lib/backend";

import { unwrap, unwrapCount } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import type { OrderView } from "./rules";
import { OPEN_ORDER_STATUSES, type OrderStatus } from "./status";

export const LIST_LIMIT = 50;
export const PAGE_SIZE = 20;

const BUYER_ROW = `id, order_number, status, buyer_deadline_at, created_at,
  service_types ( name ),
  order_charges ( price_kes_cents, price_usdt )` as const;

const PAST_ORDER_STATUSES: OrderStatus[] = ["completed", "cancelled"];

// Each query filters by owner as well as relying on row level security.

async function listBuyerOrdersSupabase(buyerId: string, limit = LIST_LIMIT) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list buyer orders",
    await supabase
      .from("orders")
      .select(BUYER_ROW)
      .eq("buyer_id", buyerId)
      .order("created_at", { ascending: false })
      .limit(limit),
  );
}

/** One page of a buyer's history, newest first. */
async function pageBuyerOrdersSupabase(buyerId: string, view: OrderView, page: number) {
  const supabase = await createSupabaseServerClient();
  const from = (page - 1) * PAGE_SIZE;
  let query = supabase.from("orders").select(BUYER_ROW).eq("buyer_id", buyerId);
  if (view === "open") query = query.in("status", OPEN_ORDER_STATUSES);
  if (view === "past") query = query.in("status", PAST_ORDER_STATUSES);
  // One extra row shows whether there is an older page.
  const rows = unwrap(
    "page buyer orders",
    await query.order("order_number", { ascending: false }).range(from, from + PAGE_SIZE),
  );
  return { orders: rows.slice(0, PAGE_SIZE), hasOlder: rows.length > PAGE_SIZE };
}

/** Everything a buyer may see about one of their orders. Null if it is not theirs. */
async function getBuyerOrderSupabase(buyerId: string, orderId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "load buyer order",
    await supabase
      .from("orders")
      .select(
        `id, order_number, status, buyer_deadline_at, turnaround_minutes, created_at,
         requires_screenshot, evidence_note, cancelled_at, cancellation_reason,
         delivered_at, review_ends_at, completed_at,
         service_types ( name, required_report_kinds ),
         order_charges ( price_kes_cents, price_usdt, kes_per_usdt,
           credit_applied_kes_cents, settled_at, voided_at, payment_due_at ),
         payments ( status )`,
      )
      .eq("id", orderId)
      .eq("buyer_id", buyerId)
      .maybeSingle(),
  );
}

async function getOrderTimelineSupabase(orderId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "load order timeline",
    await supabase.rpc("order_timeline", { p_order_id: orderId }),
  );
}

async function countOpenBuyerOrdersSupabase(buyerId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrapCount(
    "count open buyer orders",
    await supabase
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("buyer_id", buyerId)
      .in("status", OPEN_ORDER_STATUSES),
  );
}

async function countActiveSellerJobsSupabase(sellerId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrapCount(
    "count active seller jobs",
    await supabase
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("assigned_seller_id", sellerId)
      .eq("status", "assigned"),
  );
}

async function listAllOrdersSupabase(limit = LIST_LIMIT) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list all orders",
    await supabase
      .from("orders")
      .select(
        `id, order_number, status, buyer_deadline_at, created_at,
         service_types ( name ),
         buyer:profiles!orders_buyer_id_fkey ( full_name ),
         seller:profiles!orders_assigned_seller_id_fkey ( full_name ),
         order_charges ( price_kes_cents )`,
      )
      .order("created_at", { ascending: false })
      .limit(limit),
  );
}

async function countOrdersWithStatusSupabase(status: OrderStatus) {
  const supabase = await createSupabaseServerClient();
  return unwrapCount(
    "count orders by status",
    await supabase
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("status", status),
  );
}

async function fb() {
  const [views, runtime] = await Promise.all([
    import("@/features/orders-firebase/views"),
    import("@/features/orders-firebase/runtime"),
  ]);
  return { views, ...runtime };
}

// With BACKEND=firebase these read Firestore and return the same shapes.
export async function listBuyerOrders(...args: Parameters<typeof listBuyerOrdersSupabase>): ReturnType<typeof listBuyerOrdersSupabase> {
  if (backend() !== "firebase") return listBuyerOrdersSupabase(...args);
  const { views, orderDeps } = await fb();
  return (await views.listBuyerOrders(orderDeps().store, args[0], args[1])) as never;
}
export async function pageBuyerOrders(...args: Parameters<typeof pageBuyerOrdersSupabase>): ReturnType<typeof pageBuyerOrdersSupabase> {
  if (backend() !== "firebase") return pageBuyerOrdersSupabase(...args);
  const { views, orderDeps } = await fb();
  return (await views.pageBuyerOrders(orderDeps().store, args[0], args[1], args[2], PAGE_SIZE)) as never;
}
export async function getBuyerOrder(...args: Parameters<typeof getBuyerOrderSupabase>): ReturnType<typeof getBuyerOrderSupabase> {
  if (backend() !== "firebase") return getBuyerOrderSupabase(...args);
  const { views, orderDeps } = await fb();
  return (await views.getBuyerOrder(orderDeps().store, args[0], args[1])) as never;
}
export async function getOrderTimeline(...args: Parameters<typeof getOrderTimelineSupabase>): ReturnType<typeof getOrderTimelineSupabase> {
  if (backend() !== "firebase") return getOrderTimelineSupabase(...args);
  const { views, orderDeps } = await fb();
  return (await views.getOrderTimeline(orderDeps().store, args[0])) as never;
}
export async function countOpenBuyerOrders(...args: Parameters<typeof countOpenBuyerOrdersSupabase>): ReturnType<typeof countOpenBuyerOrdersSupabase> {
  if (backend() !== "firebase") return countOpenBuyerOrdersSupabase(...args);
  const { views, orderDeps } = await fb();
  return (await views.countOpenBuyerOrders(orderDeps().store, args[0])) as never;
}
export async function countActiveSellerJobs(...args: Parameters<typeof countActiveSellerJobsSupabase>): ReturnType<typeof countActiveSellerJobsSupabase> {
  if (backend() !== "firebase") return countActiveSellerJobsSupabase(...args);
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

export async function listAllOrders(limit = LIST_LIMIT): ReturnType<typeof listAllOrdersSupabase> {
  if (backend() !== "firebase") return listAllOrdersSupabase(limit);
  const { store, admin } = await adminOrders();
  return (await admin.listAllOrders(store, limit)) as never;
}

export async function countOrdersWithStatus(status: OrderStatus): Promise<number> {
  if (backend() !== "firebase") return countOrdersWithStatusSupabase(status);
  const { store, admin } = await adminOrders();
  return admin.countOrdersWithStatus(store, status);
}
