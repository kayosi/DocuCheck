import "server-only";

import { requireRole } from "@/features/auth/session";
import { backend } from "@/lib/backend";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** The buyer's own pay-later standing. Always one row. */
export async function getBuyerPayLater() {
  if (backend() === "firebase") {
    const [{ pl, deps }, buyer] = await Promise.all([firebaseParts(), requireRole("buyer")]);
    return (await pl.buyerPayLater(deps, buyer.id)) as never;
  }
  return getBuyerPayLaterSupabase();
}

async function getBuyerPayLaterSupabase() {
  const supabase = await createSupabaseServerClient();
  const rows = unwrap("load pay later", await supabase.rpc("buyer_pay_later"));
  return rows[0] ?? null;
}

export async function listPayLaterAccounts() {
  if (backend() === "firebase") {
    const { pl, deps } = await firebaseParts();
    return (await pl.adminPayLaterAccounts(deps)) as never;
  }
  return listPayLaterAccountsSupabase();
}

async function listPayLaterAccountsSupabase() {
  const supabase = await createSupabaseServerClient();
  return unwrap("list pay later accounts", await supabase.rpc("admin_pay_later_accounts"));
}

export async function listUnpaidPayLater() {
  if (backend() === "firebase") {
    const { pl, deps } = await firebaseParts();
    return (await pl.adminUnpaidPayLater(deps)) as never;
  }
  return listUnpaidPayLaterSupabase();
}

async function listUnpaidPayLaterSupabase() {
  const supabase = await createSupabaseServerClient();
  return unwrap("list unpaid pay later", await supabase.rpc("admin_unpaid_pay_later"));
}

/** What the buyer's "ask for pay later" button should show. Always one row. */
export async function getPayLaterRequestState() {
  if (backend() === "firebase") {
    const [{ pl, deps }, buyer] = await Promise.all([firebaseParts(), requireRole("buyer")]);
    return (await pl.buyerPayLaterRequest(deps, buyer.id)) as never;
  }
  return getPayLaterRequestStateSupabase();
}

async function getPayLaterRequestStateSupabase() {
  const supabase = await createSupabaseServerClient();
  const rows = unwrap("load pay later request", await supabase.rpc("buyer_pay_later_request"));
  return rows[0] ?? null;
}

export async function listPayLaterRequests() {
  if (backend() === "firebase") {
    const { pl, deps } = await firebaseParts();
    return (await pl.adminPayLaterRequests(deps)) as never;
  }
  return listPayLaterRequestsSupabase();
}

async function listPayLaterRequestsSupabase() {
  const supabase = await createSupabaseServerClient();
  return unwrap("list pay later requests", await supabase.rpc("admin_pay_later_requests"));
}

async function firebaseParts() {
  const [pl, { orderDeps }] = await Promise.all([import("../orders-firebase/pay-later"), import("../orders-firebase/runtime")]);
  return { pl, deps: orderDeps() };
}
