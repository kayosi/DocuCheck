import "server-only";

import { backend } from "@/lib/backend";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const COLUMNS = `id, action, entity_type, entity_id, metadata, created_at,
  actor:profiles!audit_logs_actor_id_fkey ( full_name )` as const;

async function firebaseRows(where: [string, string][]) {
  const runtime = await import("../orders-firebase/runtime");
  const store = runtime.orderDeps().store;
  const rows = await store.query({ collection: "auditLogs", where, orderBy: ["at", "desc"], limit: 100 });
  const actors = new Map<string, string>();
  for (const id of new Set(rows.map((r) => r.data.actorId as string | null).filter((x): x is string => !!x))) {
    actors.set(id, ((await store.get(`users/${id}`))?.fullName as string | undefined) ?? "");
  }
  return rows.map((r) => ({
    id: r.path.split("/")[1]!, action: r.data.action as string, entity_type: r.data.entityType as string, entity_id: r.data.entityId as string,
    metadata: (r.data.details ?? {}) as never, created_at: r.data.at as string,
    actor: r.data.actorId ? { full_name: actors.get(r.data.actorId as string) ?? "" } : null,
  }));
}

export async function listAuditLogs() {
  if (backend() === "firebase") return (await firebaseRows([])) as never;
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
  if (backend() === "firebase") return (await firebaseRows([["subjectId", sellerId]])) as never;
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
