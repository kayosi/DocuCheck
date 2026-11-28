import "server-only";

import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const COLUMNS = `id, action, entity_type, entity_id, metadata, created_at,
  actor:profiles!audit_logs_actor_id_fkey ( full_name )` as const;

export async function listAuditLogs() {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list audit logs",
    await supabase
      .from("audit_logs")
      .select(COLUMNS)
      .order("id", { ascending: false })
      .limit(100),
  );
}

/**
 * Administrative decisions about one checker. Automatic row-change entries are
 * left to the full audit log.
 */
export async function listSellerDecisions(sellerId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list seller decisions",
    await supabase
      .from("audit_logs")
      .select(COLUMNS)
      .eq("metadata->>seller_id", sellerId)
      .order("id", { ascending: false })
      .limit(100),
  );
}
