import "server-only";

import { unwrap, unwrapCount } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const LIMIT = 50;

export async function getSellerProfile(sellerId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "load seller profile",
    await supabase
      .from("seller_profiles")
      .select("status, delivery_minutes, suspension_reason, approved_at")
      .eq("user_id", sellerId)
      .maybeSingle(),
  );
}

export async function listSellerApplications() {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list seller applications",
    await supabase
      .from("seller_applications")
      .select(
        `id, status, created_at, phone,
         applicant:profiles!seller_applications_user_id_fkey ( full_name )`,
      )
      .order("created_at", { ascending: false })
      .limit(LIMIT),
  );
}

export async function listSellers() {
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

export async function countPendingApplications() {
  const supabase = await createSupabaseServerClient();
  return unwrapCount(
    "count pending applications",
    await supabase
      .from("seller_applications")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending"),
  );
}
