import "server-only";

import { backend } from "@/lib/backend";

import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// Buyer prices. Row level security keeps them from checkers.

async function listCurrentPricesSupabase() {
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

async function getCurrentExchangeRateSupabase() {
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

async function listPaymentMethodsSupabase() {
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

async function fb() {
  const [views, runtime] = await Promise.all([
    import("@/features/orders-firebase/views"),
    import("@/features/orders-firebase/runtime"),
  ]);
  return { views, ...runtime };
}

export async function listCurrentPrices(): ReturnType<typeof listCurrentPricesSupabase> {
  if (backend() !== "firebase") return listCurrentPricesSupabase();
  const { views, orderDeps } = await fb();
  return (await views.listCurrentPrices(orderDeps().store)) as never;
}
export async function getCurrentExchangeRate(): ReturnType<typeof getCurrentExchangeRateSupabase> {
  if (backend() !== "firebase") return getCurrentExchangeRateSupabase();
  const { views, orderDeps } = await fb();
  return (await views.getCurrentExchangeRate(orderDeps().store)) as never;
}
export async function listPaymentMethods(): ReturnType<typeof listPaymentMethodsSupabase> {
  if (backend() !== "firebase") return listPaymentMethodsSupabase();
  const { views, orderDeps } = await fb();
  return (await views.listPaymentMethods(orderDeps().store)) as never;
}
