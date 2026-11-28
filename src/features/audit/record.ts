import "server-only";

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
