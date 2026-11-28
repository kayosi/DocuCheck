import { EmptyState } from "@/components/ui/empty-state";
import { DataTable } from "@/components/ui/table";
import { formatDateTime } from "@/lib/dates";
import { formatKes } from "@/lib/money";

import { AUDIT_ACTION_LABELS } from "../labels";
import type { listAuditLogs } from "../queries";

type Entry = Awaited<ReturnType<typeof listAuditLogs>>[number];

/** The parts of an entry's details worth reading in a table. */
function details(metadata: Entry["metadata"]): string {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return "";
  const parts: string[] = [];
  if (typeof metadata.rate_kes_cents === "number") {
    parts.push(formatKes(metadata.rate_kes_cents));
  }
  if (typeof metadata.price_kes_cents === "number") {
    parts.push(formatKes(metadata.price_kes_cents));
  }
  if (typeof metadata.kes_per_usdt === "number") {
    parts.push(`KES ${metadata.kes_per_usdt} per USDT`);
  }
  if (typeof metadata.name === "string") parts.push(metadata.name);
  if (typeof metadata.receiver === "string") parts.push(metadata.receiver);
  if (typeof metadata.note === "string") parts.push(metadata.note);
  return parts.join(": ");
}

export function AuditTable({ entries }: { entries: Entry[] }) {
  return (
    <DataTable
      caption="Audit log"
      rows={entries}
      rowKey={(entry) => entry.id}
      empty={
        <EmptyState
          title="Nothing recorded yet"
          description="Approvals, price changes, payments, credit, claims and payouts are recorded here."
        />
      }
      columns={[
        { header: "Time (EAT)", nowrap: true, cell: (entry) => formatDateTime(entry.created_at) },
        { header: "Action", cell: (entry) => AUDIT_ACTION_LABELS[entry.action] ?? entry.action },
        {
          header: "Details",
          cell: (entry) => <span className="break-words">{details(entry.metadata) || "None"}</span>,
        },
        {
          header: "Record",
          cell: (entry) => (
            <span className="font-mono text-xs break-all" title={entry.entity_id}>
              {entry.entity_id.slice(0, 8)}
            </span>
          ),
        },
        {
          header: "By",
          cell: (entry) => (entry.actor ? entry.actor.full_name || "Unnamed" : "System"),
        },
      ]}
    />
  );
}
