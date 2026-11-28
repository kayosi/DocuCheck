import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable } from "@/components/ui/table";
import { formatDateTime } from "@/lib/dates";
import { formatKes } from "@/lib/money";

import type { listSellerRates } from "../queries";
import { RATE_STATUS } from "../status";

type Row = Awaited<ReturnType<typeof listSellerRates>>[number];

export function RatesTable({ rates }: { rates: Row[] }) {
  return (
    <DataTable
      caption="Checking rates"
      rows={rates}
      rowKey={(rate) => rate.id}
      empty={<EmptyState title="No rates yet" description="Proposed rates appear here." />}
      columns={[
        { header: "Check", cell: (rate) => rate.service?.name ?? "Unavailable" },
        {
          header: "Rate",
          nowrap: true,
          align: "right",
          cell: (rate) => formatKes(rate.rate_kes_cents),
        },
        { header: "Status", cell: (rate) => <StatusBadge status={RATE_STATUS[rate.status]} /> },
        {
          header: "Added (EAT)",
          nowrap: true,
          cell: (rate) => formatDateTime(rate.created_at),
        },
        { header: "Note", cell: (rate) => rate.decision_note || "None" },
      ]}
    />
  );
}
