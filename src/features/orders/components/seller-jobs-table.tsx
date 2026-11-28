import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable } from "@/components/ui/table";
import { formatDateTime } from "@/lib/dates";

import type { listSellerJobs } from "../queries";
import { ORDER_STATUS, orderReference } from "../status";

type Row = Awaited<ReturnType<typeof listSellerJobs>>[number];

export function SellerJobsTable({ jobs }: { jobs: Row[] }) {
  return (
    <DataTable
      caption="Your jobs"
      rows={jobs}
      rowKey={(job) => job.id}
      empty={
        <EmptyState
          title="No jobs yet"
          description="Booking is not open yet. Files you book will appear here with their upload deadlines."
        />
      }
      columns={[
        { header: "Order", nowrap: true, cell: (job) => orderReference(job.order_number) },
        { header: "Check", cell: (job) => job.service_types?.name ?? "Unavailable" },
        { header: "Status", cell: (job) => <StatusBadge status={ORDER_STATUS[job.status]} /> },
        {
          header: "Upload due (EAT)", nowrap: true,
          cell: (job) => (job.upload_due_at ? formatDateTime(job.upload_due_at) : "Not set"),
        },
        {
          header: "Delivered (EAT)", nowrap: true,
          cell: (job) => (job.delivered_at ? formatDateTime(job.delivered_at) : "Not delivered"),
        },
      ]}
    />
  );
}
