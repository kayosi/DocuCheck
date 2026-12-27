import "server-only";

import { backend } from "@/lib/backend";

import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Check types hold no prices, so buyers and checkers may both read them. */
async function listCheckTypesSupabase(options?: { activeOnly?: boolean }) {
  const supabase = await createSupabaseServerClient();
  const query = supabase
    .from("service_types")
    .select("id, name, description, required_report_kinds, is_active")
    .order("name")
    .limit(100);
  return unwrap(
    "list check types",
    await (options?.activeOnly ? query.eq("is_active", true) : query),
  );
}

async function fb() {
  const [views, runtime] = await Promise.all([
    import("@/features/orders-firebase/views"),
    import("@/features/orders-firebase/runtime"),
  ]);
  return { views, ...runtime };
}

export async function listCheckTypes(...args: Parameters<typeof listCheckTypesSupabase>): ReturnType<typeof listCheckTypesSupabase> {
  if (backend() !== "firebase") return listCheckTypesSupabase(...args);
  const { views, orderDeps } = await fb();
  return (await views.listCheckTypes(orderDeps().store, args[0])) as never;
}
