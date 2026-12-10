import "server-only";

import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** The buyer's own pay-later standing. Always one row. */
export async function getBuyerPayLater() {
  const supabase = await createSupabaseServerClient();
  const rows = unwrap("load pay later", await supabase.rpc("buyer_pay_later"));
  return rows[0] ?? null;
}

export async function listPayLaterAccounts() {
  const supabase = await createSupabaseServerClient();
  return unwrap("list pay later accounts", await supabase.rpc("admin_pay_later_accounts"));
}

export async function listUnpaidPayLater() {
  const supabase = await createSupabaseServerClient();
  return unwrap("list unpaid pay later", await supabase.rpc("admin_unpaid_pay_later"));
}

/** What the buyer's "ask for pay later" button should show. Always one row. */
export async function getPayLaterRequestState() {
  const supabase = await createSupabaseServerClient();
  const rows = unwrap("load pay later request", await supabase.rpc("buyer_pay_later_request"));
  return rows[0] ?? null;
}

export async function listPayLaterRequests() {
  const supabase = await createSupabaseServerClient();
  return unwrap("list pay later requests", await supabase.rpc("admin_pay_later_requests"));
}
