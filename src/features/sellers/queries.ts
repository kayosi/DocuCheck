import "server-only";

import { backend } from "@/lib/backend";
import { unwrap, unwrapCount } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// Every query runs as the signed-in user, so row level security limits a
// non-administrator to their own records.

const LIMIT = 200;

async function fb() {
  const [core, runtime] = await Promise.all([import("../sellers-firebase/core"), import("../orders-firebase/runtime")]);
  return { core, store: runtime.orderDeps().store };
}

export async function getSellerProfile(sellerId: string) {
  if (backend() === "firebase") {
    const { core, store } = await fb();
    return (await core.sellerProfile(store, sellerId)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "load seller profile",
    await supabase
      .from("seller_profiles")
      .select("status, delivery_minutes, suspension_reason, suspended_at, approved_at")
      .eq("user_id", sellerId)
      .maybeSingle(),
  );
}

export async function getLatestApplication(userId: string) {
  if (backend() === "firebase") {
    const { core, store } = await fb();
    return (await core.latestApplication(store, userId)) as never;
  }
  const supabase = await createSupabaseServerClient();
  const rows = unwrap(
    "load latest application",
    await supabase
      .from("seller_applications")
      .select(
        `id, status, experience, tools_description, phone, telegram_username,
         delivery_minutes, review_note, reviewed_at, created_at`,
      )
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1),
  );
  return rows[0] ?? null;
}

export async function getApplication(applicationId: string) {
  if (backend() === "firebase") {
    const { core, store } = await fb();
    return (await core.getApplication(store, applicationId)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "load application",
    await supabase
      .from("seller_applications")
      .select(
        `id, user_id, status, experience, tools_description, phone, telegram_username,
         delivery_minutes, review_note, reviewed_at, created_at,
         applicant:profiles!seller_applications_user_id_fkey ( full_name, status, role, created_at )`,
      )
      .eq("id", applicationId)
      .maybeSingle(),
  );
}

/** Pending applications oldest first (the review queue); others newest first. */
export async function listApplications(queue: "pending" | "closed") {
  if (backend() === "firebase") {
    const { core, store } = await fb();
    return (await core.listApplications(store, queue)) as never;
  }
  const supabase = await createSupabaseServerClient();
  const query = supabase
    .from("seller_applications")
    .select(
      `id, status, created_at, phone,
       applicant:profiles!seller_applications_user_id_fkey ( full_name )`,
    );
  return unwrap(
    "list applications",
    await (queue === "pending"
      ? query.eq("status", "pending").order("created_at", { ascending: true })
      : query
          .in("status", ["approved", "rejected", "withdrawn"])
          .order("created_at", { ascending: false })
    ).limit(queue === "pending" ? LIMIT : 20),
  );
}

export async function listSellers() {
  if (backend() === "firebase") {
    const { core, store } = await fb();
    return (await core.listSellers(store)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list sellers",
    await supabase
      .from("seller_profiles")
      .select(
        `user_id, status, delivery_minutes, approved_at,
         account:profiles!seller_profiles_user_id_fkey ( full_name )`,
      )
      .order("approved_at", { ascending: false })
      .limit(LIMIT),
  );
}

export async function getSellerDetail(sellerId: string) {
  if (backend() === "firebase") {
    const { core, store } = await fb();
    return (await core.sellerDetail(store, sellerId)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "load seller detail",
    await supabase
      .from("seller_profiles")
      .select(
        `user_id, status, delivery_minutes, approved_at, suspended_at, suspension_reason,
         account:profiles!seller_profiles_user_id_fkey ( full_name, phone, status )`,
      )
      .eq("user_id", sellerId)
      .maybeSingle(),
  );
}

export async function listSellerRates(sellerId: string) {
  if (backend() === "firebase") {
    const { core, store } = await fb();
    return (await core.sellerRates(store, sellerId)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list seller rates",
    await supabase
      .from("seller_rates")
      .select(
        `id, service_type_id, rate_kes_cents, status, decision_note, decided_at, created_at,
         service:service_types ( name )`,
      )
      .eq("seller_id", sellerId)
      .order("created_at", { ascending: false })
      .limit(LIMIT),
  );
}

/** Proposals from approved checkers; applicants' rates wait for their review. */
export async function listPendingRates() {
  if (backend() === "firebase") {
    const { core, store } = await fb();
    return (await core.listPendingRates(store)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list pending rates",
    await supabase
      .from("seller_rates")
      .select(
        `id, seller_id, rate_kes_cents, created_at,
         service:service_types ( name ),
         seller:profiles!seller_rates_seller_id_fkey!inner ( full_name, role )`,
      )
      .eq("status", "proposed")
      .eq("seller.role", "seller")
      .order("created_at", { ascending: true })
      .limit(LIMIT),
  );
}

export async function countPendingRates() {
  if (backend() === "firebase") {
    const { core, store } = await fb();
    return (await core.countPendingRates(store)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrapCount(
    "count pending rates",
    await supabase
      .from("seller_rates")
      .select("id, seller:profiles!seller_rates_seller_id_fkey!inner ( role )", {
        count: "exact",
        head: true,
      })
      .eq("status", "proposed")
      .eq("seller.role", "seller"),
  );
}

export async function countPendingApplications() {
  if (backend() === "firebase") {
    const { core, store } = await fb();
    return (await core.countPendingApplications(store)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrapCount(
    "count pending applications",
    await supabase
      .from("seller_applications")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending"),
  );
}

/** Orders or credit prevent an account from becoming a checker. */
export async function hasBuyerActivity(userId: string): Promise<boolean> {
  if (backend() === "firebase") {
    const { core, store } = await fb();
    return (await core.buyerActivity(store, userId)) as never;
  }
  const supabase = await createSupabaseServerClient();
  const [orders, credit] = await Promise.all([
    supabase.from("orders").select("id", { count: "exact", head: true }).eq("buyer_id", userId),
    supabase
      .from("credit_ledger")
      .select("id", { count: "exact", head: true })
      .eq("buyer_id", userId),
  ]);
  return (
    unwrapCount("count applicant orders", orders) + unwrapCount("count applicant credit", credit) >
    0
  );
}

/** Sign-in email and phone. The database refuses anyone but an administrator. */
export async function getAccountContact(userId: string) {
  if (backend() === "firebase") {
    const { core, store } = await fb();
    return (await core.accountContact(store, userId)) as never;
  }
  const supabase = await createSupabaseServerClient();
  const rows = unwrap(
    "load account contact",
    await supabase.rpc("admin_account_contact", { p_user_id: userId }),
  );
  const row = rows[0];
  return {
    email: row?.email || null,
    phone: row?.phone ? `+${row.phone.replace(/^\+/, "")}` : null,
  };
}
