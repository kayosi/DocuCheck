import "server-only";

import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function listAuditLogs() {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list audit logs",
    await supabase
      .from("audit_logs")
      .select(
        `id, action, entity_type, entity_id, created_at,
         actor:profiles!audit_logs_actor_id_fkey ( full_name )`,
      )
      .order("id", { ascending: false })
      .limit(100),
  );
}
