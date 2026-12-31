import { newId } from "./keys";
import type { Tx } from "./types";

export type AuditInput = {
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  /** The person or record a decision is about, so a page can list decisions about one checker. */
  subjectId?: string;
  details?: Record<string, string | number | boolean | null>;
  at: string;
};

/**
 * Appends to the audit trail. Entries are created, never updated or deleted:
 * the application has no code path that changes one, and the Firestore rules
 * give clients no access at all. Needs no reads, so it can run last.
 */
export function writeAudit(tx: Tx, input: AuditInput): string {
  const id = newId();
  tx.create(`auditLogs/${id}`, {
    actorId: input.actorId,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    subjectId: input.subjectId ?? null,
    details: input.details ?? {},
    at: input.at,
  });
  return id;
}
