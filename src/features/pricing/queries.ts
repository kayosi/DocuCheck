import "server-only";

import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// Buyer prices. Row level security keeps them from checkers.

export async function listCurrentPrices() {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list current prices",
    await supabase
      .from("buyer_prices")
      .select("id, service_type_id, turnaround_minutes, price_kes_cents, service_types ( name )")
      .is("retired_at", null)
      .order("turnaround_minutes")
      .limit(500),
  );
}

export async function getCurrentExchangeRate() {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "load exchange rate",
    await supabase
      .from("exchange_rates")
      .select("id, kes_per_usdt, created_at")
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle(),
  );
}

export async function listPaymentMethods() {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list payment methods",
    await supabase
      .from("payment_methods")
      .select("id, currency, name, receiver, instructions, provider, created_at")
      .is("retired_at", null)
      .order("currency")
      .limit(10),
  );
}
