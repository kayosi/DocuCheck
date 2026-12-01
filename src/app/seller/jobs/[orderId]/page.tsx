import { Download } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { buttonStyles } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Countdown } from "@/components/ui/countdown";
import { DetailList } from "@/components/ui/detail-list";
import { DoneNotice } from "@/components/ui/done-notice";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireRole } from "@/features/auth/session";
import { runDeadlineSweep } from "@/features/booking/deadlines.server";
import { listJobDocuments, listOwnJobs } from "@/features/booking/queries";
import { JOB_STATE, jobState } from "@/features/booking/rules";
import { requiredReportLabels } from "@/features/catalog/reports";
import { DOCUMENT_TYPES, formatBytes } from "@/features/documents/rules";
import { orderReference } from "@/features/orders/status";
import { requireActiveChecker } from "@/features/sellers/gate";
import { formatDateTime } from "@/lib/dates";
import { formatKes } from "@/lib/money";
import { uuidSchema } from "@/lib/validation";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Job" };

export default async function SellerJobPage({
  params,
  searchParams,
}: PageProps<"/seller/jobs/[orderId]">) {
  const viewer = await requireRole("seller");
  const { orderId } = await params;
  if (!uuidSchema.safeParse(orderId).success) notFound();
  await runDeadlineSweep();
  await requireActiveChecker(viewer.id);
  const [job] = await listOwnJobs(orderId);
  // The same answer for a missing order and one that was never theirs.
  if (!job) notFound();

  const state = jobState(job);
  const working = state === "active";
  // The database returns nothing unless the file is open to them now.
  const documents = working || state === "delivered" ? await listJobDocuments(job.order_id) : [];
  const reference = orderReference(job.order_number);
  const { done } = await searchParams;

  return (
    <div className="space-y-6">
      <AutoRefresh seconds={30} />
      <Link href="/seller/jobs" className="inline-block py-1 text-sm font-semibold underline">
        My jobs
      </Link>
      <PageHeader title={`Job ${reference}`} description={job.service_name} />
      <DoneNotice done={done} />

      <Card>
        <CardBody className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <StatusBadge status={JOB_STATE[state]} />
            <p>
              {working
                ? `Upload by ${formatDateTime(job.upload_due_at)} (EAT)`
                : `Upload was due ${formatDateTime(job.upload_due_at)} (EAT)`}
            </p>
          </div>
          {working ? (
            <p className="text-3xl font-semibold">
              <Countdown until={job.upload_due_at} refreshOnEnd />
            </p>
          ) : null}
        </CardBody>
      </Card>

      {state === "missed" ? (
        <Alert tone="danger" title="This job was taken back">
          No report arrived in time, so the miss was recorded and the document closed to you.
          Delete any copy you downloaded.
        </Alert>
      ) : null}
      {state === "cancelled" || state === "released" ? (
        <Alert tone="warning" title="This job is no longer yours">
          Stop work on it and delete any copy of the document.
        </Alert>
      ) : null}
      {state === "late" ? (
        <Alert tone="danger" title="The upload time has passed">
          The document is closed. The job is about to be taken back.
        </Alert>
      ) : null}

      {working ? (
        <>
          <Alert tone="warning" title="Report upload is not available yet">
            This version of DocuCheck cannot receive reports. Contact the administrator before
            the upload time.
          </Alert>
          <Card>
            <CardHeader
              title="Document"
              description="Use it only for this check. Do not share it or add it to any database that stores student work."
            />
            {documents.length === 0 ? (
              <CardBody>
                <p>The document is not available. Contact the administrator.</p>
              </CardBody>
            ) : (
              <ul className="divide-y divide-line">
                {documents.map((document) => (
                  <li
                    key={document.document_id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6"
                  >
                    <p>
                      <span className="font-semibold">
                        {document.mime_type === DOCUMENT_TYPES.pdf ? "PDF" : "Word"} document
                      </span>
                      <span className="block text-sm text-ink-muted">
                        {formatBytes(document.size_bytes)}
                      </span>
                    </p>
                    {/* A plain link: prefetching would create download links nobody asked for. */}
                    <a
                      href={`/seller/jobs/${job.order_id}/documents/${document.document_id}`}
                      className={buttonStyles()}
                    >
                      <Download aria-hidden className="size-4" />
                      Download
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      ) : null}

      <Card>
        <CardHeader title="Job details" />
        <CardBody>
          <DetailList
            items={[
              {
                label: "You upload",
                value: requiredReportLabels(job.required_reports, job.requires_screenshot),
              },
              ...(job.evidence_note
                ? [{ label: "Buyer's instructions", value: job.evidence_note }]
                : []),
              { label: "Agreed earnings", value: formatKes(job.rate_kes_cents) },
              { label: "Booked (EAT)", value: formatDateTime(job.assigned_at) },
              { label: "Upload due (EAT)", value: formatDateTime(job.upload_due_at) },
              ...(job.buyer_deadline_at
                ? [
                    {
                      label: "Buyer's deadline (EAT)",
                      value: formatDateTime(job.buyer_deadline_at),
                    },
                  ]
                : []),
              ...(job.released_at
                ? [{ label: "Taken back (EAT)", value: formatDateTime(job.released_at) }]
                : []),
            ]}
          />
        </CardBody>
      </Card>
    </div>
  );
}
