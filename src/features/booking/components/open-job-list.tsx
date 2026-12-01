import { Countdown } from "@/components/ui/countdown";
import { EmptyState } from "@/components/ui/empty-state";
import { requiredReportLabels } from "@/features/catalog/reports";
import { orderReference } from "@/features/orders/status";
import { formatDateTime } from "@/lib/dates";
import { formatKes } from "@/lib/money";

import type { OpenJob } from "../queries";
import { BookJob } from "./book-job";

/** The work pool: soonest deadline first. */
export function OpenJobList({
  jobs,
  usualMinutes,
}: {
  jobs: OpenJob[];
  usualMinutes: number | null;
}) {
  if (jobs.length === 0) {
    return (
      <EmptyState
        title="No open files right now"
        description="Paid orders matching your approved rates appear here. This page updates by itself."
      />
    );
  }
  return (
    <ul className="divide-y divide-line" aria-label="Open files">
      {jobs.map((job) => {
        const reference = orderReference(job.order_number);
        const reports = requiredReportLabels(job.required_reports, job.requires_screenshot);
        const earnings = formatKes(job.rate_kes_cents);
        return (
          <li
            key={job.order_id}
            className="grid grid-cols-2 items-center gap-x-4 gap-y-3 px-4 py-4 sm:px-6 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.3fr)_auto]"
          >
            <div className="col-span-2 min-w-0 md:col-span-1">
              <p className="font-semibold">
                {job.service_name} <span className="text-ink-muted">{reference}</span>
              </p>
              <p className="mt-0.5 text-sm text-ink-muted">Upload: {reports}</p>
            </div>
            <div>
              <p className="text-sm text-ink-muted">You earn</p>
              <p className="text-lg font-semibold tabular-nums">{earnings}</p>
            </div>
            <div>
              <p className="text-sm text-ink-muted">
                Due {formatDateTime(job.buyer_deadline_at)}
              </p>
              <p className="font-semibold">
                <Countdown until={job.buyer_deadline_at} refreshOnEnd />
              </p>
            </div>
            <div className="col-span-2 md:col-span-1 md:justify-self-end [&>button]:w-full">
              <BookJob
                orderId={job.order_id}
                reference={reference}
                rateId={job.rate_id}
                earnings={earnings}
                service={job.service_name}
                reports={reports}
                buyerDeadline={job.buyer_deadline_at}
                usualMinutes={usualMinutes}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
