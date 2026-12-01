import Link from "next/link";

import { buttonStyles } from "@/components/ui/button";
import { Countdown } from "@/components/ui/countdown";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable } from "@/components/ui/table";
import { requiredReportLabels } from "@/features/catalog/reports";
import { orderReference } from "@/features/orders/status";
import { formatDateTime } from "@/lib/dates";
import { formatKes } from "@/lib/money";

import type { Job } from "../queries";
import { JOB_STATE, jobState } from "../rules";

/** Jobs the checker is working on now, with the time each has left. */
export function ActiveJobList({ jobs }: { jobs: Job[] }) {
  if (jobs.length === 0) {
    return (
      <EmptyState
        title="No active jobs"
        description="Files you book appear here with the time you have to upload."
        action={
          <Link href="/seller/pool" className={buttonStyles()}>
            See open files
          </Link>
        }
      />
    );
  }
  return (
    <ul className="divide-y divide-line" aria-label="Active jobs">
      {jobs.map((job) => (
        <li
          key={job.assignment_id}
          className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4 sm:px-6"
        >
          <div className="min-w-0">
            <p className="font-semibold">
              {job.service_name}{" "}
              <span className="text-ink-muted">{orderReference(job.order_number)}</span>
            </p>
            <p className="mt-0.5 text-sm text-ink-muted">
              Upload: {requiredReportLabels(job.required_reports, job.requires_screenshot)}. You
              earn {formatKes(job.rate_kes_cents)}.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <div>
              <p className="text-xl font-semibold">
                <Countdown until={job.upload_due_at} refreshOnEnd />
              </p>
              <p className="text-sm text-ink-muted">
                Upload by {formatDateTime(job.upload_due_at)}
              </p>
            </div>
            <Link href={`/seller/jobs/${job.order_id}`} className={buttonStyles()}>
              Open job<span className="sr-only"> {orderReference(job.order_number)}</span>
            </Link>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function JobHistoryTable({ jobs }: { jobs: Job[] }) {
  return (
    <DataTable
      caption="Earlier jobs"
      rows={jobs}
      rowKey={(job) => job.assignment_id}
      empty={
        <EmptyState
          title="No earlier jobs"
          description="Delivered, missed and released jobs are listed here."
        />
      }
      columns={[
        {
          header: "Order",
          nowrap: true,
          cell: (job) => (
            <Link href={`/seller/jobs/${job.order_id}`} className="font-semibold underline">
              {orderReference(job.order_number)}
            </Link>
          ),
        },
        { header: "Check", cell: (job) => job.service_name },
        {
          header: "Outcome",
          cell: (job) => <StatusBadge status={JOB_STATE[jobState(job)]} />,
        },
        { header: "Booked (EAT)", nowrap: true, cell: (job) => formatDateTime(job.assigned_at) },
        {
          header: "Upload due (EAT)",
          nowrap: true,
          cell: (job) => formatDateTime(job.upload_due_at),
        },
        {
          header: "Agreed earnings",
          nowrap: true,
          align: "right",
          cell: (job) => formatKes(job.rate_kes_cents),
        },
      ]}
    />
  );
}
