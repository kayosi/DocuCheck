import "server-only";

import { unwrapCount } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function countFailedNotifications() {
  const supabase = await createSupabaseServerClient();
  return unwrapCount(
    "count failed notifications",
    await supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("status", "failed"),
  );
}
