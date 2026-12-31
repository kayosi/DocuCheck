import "server-only";

import { backend } from "@/lib/backend";
import { logger } from "@/lib/logger";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";

type AuditEntry = {
  actorId: string | null;
  /** Dotted name such as "auth.password_changed". */
  action: string;
  entityType: string;
  entityId: string;
  metadata?: { [key: string]: Json };
};

/**
 * Records an event that the database triggers cannot see. Changes to sensitive
 * tables are already audited by the database and do not need this.
 *
 * Failure is logged rather than thrown, because it is called after the event.
 */
export async function recordAudit(entry: AuditEntry): Promise<void> {
  try {
    if (backend() === "firebase") {
      const [{ writeAudit }, runtime] = await Promise.all([import("@/lib/store/audit"), import("../orders-firebase/runtime")]);
      const deps = runtime.orderDeps();
      const details = Object.fromEntries(Object.entries(entry.metadata ?? {}).filter(([, v]) => v === null || ["string", "number", "boolean"].includes(typeof v))) as Record<string, string | number | boolean | null>;
      await deps.store.transaction(async (tx) => {
        writeAudit(tx, { actorId: entry.actorId, action: entry.action, entityType: entry.entityType, entityId: entry.entityId, details, at: deps.now().toISOString() });
      });
      return;
    }
    const { error } = await createSupabaseAdminClient()
      .from("audit_logs")
      .insert({
        actor_id: entry.actorId,
        action: entry.action,
        entity_type: entry.entityType,
        entity_id: entry.entityId,
        metadata: entry.metadata ?? {},
      });
    if (error) throw new Error(`${error.code} ${error.message}`);
  } catch (error) {
    logger.error("Audit log write failed", { action: entry.action, error });
  }
}
