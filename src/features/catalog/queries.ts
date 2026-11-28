import "server-only";

import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Check types hold no prices, so buyers and checkers may both read them. */
export async function listCheckTypes(options?: { activeOnly?: boolean }) {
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
