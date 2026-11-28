import "server-only";

import { unwrap, unwrapCount } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { OPEN_ORDER_STATUSES, type OrderStatus } from "./status";

export const LIST_LIMIT = 50;

// Each query filters by owner as well as relying on row level security.

export async function listBuyerOrders(buyerId: string, limit = LIST_LIMIT) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list buyer orders",
    await supabase
      .from("orders")
      .select(
        `id, order_number, status, buyer_deadline_at, created_at,
         service_types ( name ),
         order_charges ( price_kes_cents, price_usdt )`,
      )
      .eq("buyer_id", buyerId)
      .order("created_at", { ascending: false })
      .limit(limit),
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
