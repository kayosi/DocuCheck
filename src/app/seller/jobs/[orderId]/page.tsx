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
import { ChatView } from "@/features/chat/components/chat-view";
import { SellerAnswer } from "@/features/claims/components/claim-forms";
import { listSellerClaims } from "@/features/claims/queries";
import { CLAIM_CATEGORY, CLAIM_STATUS } from "@/features/claims/status";
import { ReportSubmission } from "@/features/reports/components/report-submission";
import { listReportFiles } from "@/features/reports/queries";
import { isReportKind, REPORT_KIND_LABEL } from "@/features/reports/rules";
import { SCAN_STATUS } from "@/features/documents/status";
import { publicEnv } from "@/lib/env/public";
import { DOCUMENT_TYPES, formatBytes } from "@/features/documents/rules";
import { orderReference } from "@/features/orders/status";
import { requireActiveChecker } from "@/features/sellers/gate";
import { formatDateTime, isFuture } from "@/lib/dates";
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
  const holding = ["active", "submitted", "delivered", "completed"].includes(state);
  const [files, claims] = holding
    ? await Promise.all([listReportFiles(job.order_id), listSellerClaims(job.order_id)])
    : [[], []];
  const openClaim = claims.find((claim) =>
    ["open", "seller_responded", "corrected", "escalated"].includes(claim.status),
  );
  // A complaint the checker may still correct: not yet answered and in time.
  const correcting =
    state === "delivered" &&
    openClaim?.status === "open" &&
    openClaim.seller_action === null &&
    openClaim.seller_response_due_at !== null &&
    isFuture(openClaim.seller_response_due_at) &&
    ["missing_report", "incorrect_report", "quality", "other"].includes(openClaim.category);
  const kinds = job.required_reports
    .concat(job.requires_screenshot ? ["screenshot"] : [])
    .filter((kind, index, all) => isReportKind(kind) && all.indexOf(kind) === index)
    .filter(isReportKind);
  // The database returns nothing unless the file is open to them now.
  const documents =
    working || state === "submitted" || state === "delivered"
      ? await listJobDocuments(job.order_id)
      : [];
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
          {state === "delivered" && job.review_ends_at ? (
            <p className="text-sm text-ink-muted">
              Problem window ends {formatDateTime(job.review_ends_at)} (EAT)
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
          <Card>
            <CardHeader
              title="Upload your reports"
              description="Add every file below, then submit them together. Nothing reaches the buyer until all of them pass the security check."
            />
            <CardBody>
              <ReportSubmission
                orderId={job.order_id}
                apiKey={publicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}
                kinds={kinds}
                correction={false}
              />
            </CardBody>
          </Card>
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

      {state === "submitted" ? (
        <Alert tone="info" title="Reports submitted">
          Your files are waiting for the security check. You are not late. The buyer receives them as
          soon as every file passes.
        </Alert>
      ) : null}

      {openClaim ? (
        <Card>
          <CardHeader
            title="A problem was reported"
            description={CLAIM_CATEGORY[openClaim.category]}
            action={<StatusBadge status={CLAIM_STATUS[openClaim.status]} />}
          />
          <CardBody className="space-y-4">
            {openClaim.description ? (
              <p className="break-words whitespace-pre-wrap">{openClaim.description}</p>
            ) : null}
            {correcting ? (
              <>
                <p>
                  Upload corrected files and send them, or disagree. Answer by{" "}
                  <strong>{formatDateTime(openClaim.seller_response_due_at!)} (EAT)</strong>:{" "}
                  <Countdown until={openClaim.seller_response_due_at!} refreshOnEnd />
                </p>
                <ReportSubmission
                  orderId={job.order_id}
                  apiKey={publicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}
                  kinds={kinds}
                  correction
                />
                <SellerAnswer
                  orderId={job.order_id}
                  claimId={openClaim.claim_id}
                  label="Or explain why you disagree"
                  button="Disagree with the report"
                />
              </>
            ) : openClaim.status === "escalated" && openClaim.seller_action === null ? (
              <SellerAnswer
                orderId={job.order_id}
                claimId={openClaim.claim_id}
                label="Your statement for the administrator"
                button="Send statement"
              />
            ) : (
              <p className="text-ink-muted">
                The administrator is reviewing this. Your earning for the job is held until then.
              </p>
            )}
          </CardBody>
        </Card>
      ) : null}

      {files.length > 0 ? (
        <Card>
          <CardHeader title="Your uploaded files" />
          <ul className="divide-y divide-line">
            {files.map((file) => (
              <li key={file.upload_id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
                <p>
                  <span className="font-semibold">{REPORT_KIND_LABEL[file.kind]}</span>
                  <span className="block text-sm break-all text-ink-muted">
                    {file.filename}, {formatBytes(file.size_bytes)}
                    {file.rejection_reason ? `. ${file.rejection_reason}` : ""}
                  </span>
                </p>
                <StatusBadge
                  status={
                    file.delivered_at
                      ? { label: `Delivered, version ${file.version}`, tone: "success" }
                      : file.status === "rejected"
                        ? { label: "Not used", tone: "neutral" }
                        : file.submitted_at
                          ? SCAN_STATUS[file.scan_status]
                          : { label: "Not submitted", tone: "neutral" }
                  }
                />
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {holding ? <ChatView orderId={job.order_id} /> : null}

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
