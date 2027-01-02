import "server-only";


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

export async function listAuditLogs(): Promise<{ id: number; action: string; entity_type: string; entity_id: string; metadata: NonNullable<import("@/lib/db-types").Json>; created_at: string; actor: { full_name: string; } | null; }[]> {
 return (await firebaseRows([])) as never;
}

/**
 * Administrative decisions about one checker. Automatic row-change entries are
 * left to the full audit log.
 */
export async function listSellerDecisions(sellerId: string): Promise<{ id: number; action: string; entity_type: string; entity_id: string; metadata: NonNullable<import("@/lib/db-types").Json>; created_at: string; actor: { full_name: string; } | null; }[]> {
 return (await firebaseRows([["subjectId", sellerId]])) as never;
}
