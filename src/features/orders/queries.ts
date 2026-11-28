import "server-only";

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

export async function listBuyerOrders(buyerId: string, limit = LIST_LIMIT) {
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
export async function pageBuyerOrders(buyerId: string, view: OrderView, page: number) {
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
export async function getBuyerOrder(buyerId: string, orderId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "load buyer order",
    await supabase
      .from("orders")
      .select(
        `id, order_number, status, buyer_deadline_at, turnaround_minutes, created_at,
         requires_screenshot, evidence_note, cancelled_at, cancellation_reason,
         service_types ( name, required_report_kinds ),
         order_charges ( price_kes_cents, price_usdt, kes_per_usdt,
           credit_applied_kes_cents, voided_at ),
         payments ( id, status, provider_transaction_id, currency, expected_amount,
           created_at )`,
      )
      .eq("id", orderId)
      .eq("buyer_id", buyerId)
      .maybeSingle(),
  );
}

export async function getOrderTimeline(orderId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "load order timeline",
    await supabase.rpc("order_timeline", { p_order_id: orderId }),
  );
}

export async function countOpenBuyerOrders(buyerId: string) {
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

export async function listSellerJobs(sellerId: string, limit = LIST_LIMIT) {
  const supabase = await createSupabaseServerClient();
  // Only fields a checker needs: no buyer details and no buyer price.
  return unwrap(
    "list seller jobs",
    await supabase
      .from("orders")
      .select(
        `id, order_number, status, upload_due_at, delivered_at,
         service_types ( name )`,
      )
      .eq("assigned_seller_id", sellerId)
      .order("upload_due_at", { ascending: false })
      .limit(limit),
  );
}

export async function countActiveSellerJobs(sellerId: string) {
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

export async function listAllOrders(limit = LIST_LIMIT) {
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

export async function countOrdersWithStatus(status: OrderStatus) {
  const supabase = await createSupabaseServerClient();
  return unwrapCount(
    "count orders by status",
    await supabase
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("status", status),
  );
}
