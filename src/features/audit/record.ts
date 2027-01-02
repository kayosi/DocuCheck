import "server-only";

import type { Json } from "@/lib/db-types";
import { logger } from "@/lib/logger";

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
    const [{ writeAudit }, runtime] = await Promise.all([import("@/lib/store/audit"), import("../orders-firebase/runtime")]);
    const deps = runtime.orderDeps();
    const details = Object.fromEntries(Object.entries(entry.metadata ?? {}).filter(([, v]) => v === null || ["string", "number", "boolean"].includes(typeof v))) as Record<string, string | number | boolean | null>;
    await deps.store.transaction(async (tx) => {
      writeAudit(tx, { actorId: entry.actorId, action: entry.action, entityType: entry.entityType, entityId: entry.entityId, details, at: deps.now().toISOString() });
    });
    return;
  } catch (error) {
    logger.error("Audit log write failed", { action: entry.action, error });
  }
}
