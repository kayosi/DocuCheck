import Link from "next/link";
import { notFound } from "next/navigation";

import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { DetailList } from "@/components/ui/detail-list";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { AuditTable } from "@/features/audit/components/audit-table";
import { listSellerDecisions } from "@/features/audit/queries";
import { textLinkStyles } from "@/features/auth/components/auth-card";
import { requireRole } from "@/features/auth/session";
import { listCheckTypes } from "@/features/catalog/queries";
import { runDeadlineSweep } from "@/features/booking/deadlines.server";
import {
  ASSIGNMENT_LIMIT,
  countMissedDeadlines,
  listSellerAssignments,
} from "@/features/booking/queries";
import { JOB_STATE, jobState } from "@/features/booking/rules";
import { countActiveSellerJobs } from "@/features/orders/queries";
import { orderReference } from "@/features/orders/status";
import { DataTable } from "@/components/ui/table";
import {
  RateDecisionForm,
  SetRateForm,
  SuspensionForm,
} from "@/features/sellers/components/admin-forms";
import { DoneNotice } from "@/components/ui/done-notice";
import { RatesTable } from "@/features/sellers/components/rates-table";
import {
  getAccountContact,
  getLatestApplication,
  getSellerDetail,
  listSellerRates,
} from "@/features/sellers/queries";
import { SELLER_STATUS } from "@/features/sellers/status";
import { formatDateTime, formatMinutes } from "@/lib/dates";
import { formatKes } from "@/lib/money";
import { uuidSchema } from "@/lib/validation";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Checker" };

export default async function AdminSellerPage({
  params,
  searchParams,
}: PageProps<"/admin/sellers/[sellerId]">) {
  await requireRole("admin");
  const id = uuidSchema.safeParse((await params).sellerId);
  if (!id.success) notFound();
  await runDeadlineSweep();
  const seller = await getSellerDetail(id.data);
  if (!seller) notFound();

  const [contact, application, rates, checkTypes, activeJobs, decisions, jobs, missed, { done }] =
    await Promise.all([
      getAccountContact(seller.user_id),
      getLatestApplication(seller.user_id),
      listSellerRates(seller.user_id),
      listCheckTypes({ activeOnly: true }),
      countActiveSellerJobs(seller.user_id),
      listSellerDecisions(seller.user_id),
      listSellerAssignments(seller.user_id),
      countMissedDeadlines(seller.user_id),
      searchParams,
    ]);
  const suspended = seller.status === "suspended";
  const waiting = rates.filter((rate) => rate.status === "proposed");

  return (
    <div className="space-y-6">
      <div>
        <p className="mb-2 text-sm">
          <Link href="/admin/sellers" className={textLinkStyles}>
            Back to sellers
          </Link>
        </p>
        <PageHeader title={seller.account?.full_name || "Unnamed checker"} />
      </div>
      <DoneNotice done={done} />

      <Card>
        <CardHeader title="Checker" action={<StatusBadge status={SELLER_STATUS[seller.status]} />} />
        <CardBody>
          <DetailList
            items={[
              { label: "Sign-in email", value: contact.email ?? "None" },
              { label: "Sign-in phone", value: contact.phone ?? "None" },
              {
                label: "Contact phone",
                value: seller.account?.phone ?? application?.phone ?? "None",
              },
              {
                label: "Telegram",
                value: application?.telegram_username
                  ? `@${application.telegram_username}`
                  : "Not given",
              },
              { label: "Approved (EAT)", value: formatDateTime(seller.approved_at) },
              {
                label: "Delivery time",
                value: seller.delivery_minutes
                  ? formatMinutes(seller.delivery_minutes)
                  : "Not set",
              },
              { label: "Active jobs", value: activeJobs },
              { label: "Missed deadlines", value: missed },
              ...(suspended
                ? [
                    {
                      label: "Suspended (EAT)",
                      value: seller.suspended_at ? formatDateTime(seller.suspended_at) : "Unknown",
                    },
                    { label: "Suspension reason", value: seller.suspension_reason },
                  ]
                : []),
              ...(application
                ? [
                    {
                      label: "Application",
                      value: (
                        <Link
                          href={`/admin/sellers/applications/${application.id}`}
                          className={textLinkStyles}
                        >
                          View application
                        </Link>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        </CardBody>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Jobs" description={`The ${ASSIGNMENT_LIMIT} most recent.`} />
        <DataTable
          caption="Jobs"
          rows={jobs}
          rowKey={(job) => job.id}
          empty={<EmptyState title="No jobs yet" description="Bookings appear here." />}
          columns={[
            {
              header: "Order",
              nowrap: true,
              cell: (job) =>
                job.orders ? (
                  <Link href={`/admin/orders/${job.order_id}`} className={textLinkStyles}>
                    {orderReference(job.orders.order_number)}
                  </Link>
                ) : (
                  "Unavailable"
                ),
            },
            {
              header: "Outcome",
              cell: (job) => (
                <StatusBadge
                  status={
                    JOB_STATE[
                      jobState({
                        release_reason: job.release_reason,
                        order_status: job.orders?.status ?? null,
                        upload_due_at: job.upload_due_at,
                      })
                    ]
                  }
                />
              ),
            },
            {
              header: "Booked (EAT)",
              nowrap: true,
              cell: (job) => formatDateTime(job.assigned_at),
            },
            {
              header: "Upload due (EAT)",
              nowrap: true,
              cell: (job) => formatDateTime(job.upload_due_at),
            },
          ]}
        />
      </Card>

      <Card>
        <CardHeader title="Rates awaiting approval" />
        {waiting.length === 0 ? (
          <EmptyState
            title="No rates waiting"
            description="Rates this checker proposes appear here."
          />
        ) : (
          <ul className="divide-y divide-line">
            {waiting.map((rate) => (
              <li key={rate.id} className="space-y-3 px-4 py-4 sm:px-6">
                <p>
                  <span className="font-semibold">{rate.service?.name ?? "Unavailable"}</span>
                  {`: ${formatKes(rate.rate_kes_cents)}, proposed ${formatDateTime(rate.created_at)} EAT`}
                </p>
                <RateDecisionForm rateId={rate.id} />
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Rate history" description="The 200 most recent." />
        <RatesTable rates={rates} />
      </Card>

      <Card>
        <CardHeader title="Set a rate" />
        {checkTypes.length === 0 ? (
          <EmptyState
            title="No check types available"
            description="Add or restore a check type first."
          />
        ) : (
          <CardBody>
            <SetRateForm sellerId={seller.user_id} checkTypes={checkTypes} />
          </CardBody>
        )}
      </Card>

      <Card>
        <CardHeader
          title={suspended ? "Reinstate" : "Suspend"}
          description={
            suspended
              ? "Restores access to checker features."
              : activeJobs > 0
                ? `This checker has ${activeJobs} active job(s). Suspension closes their documents and returns those orders to the pool.`
                : "Blocks booking, documents and rate changes until reinstated."
          }
        />
        <CardBody>
          {/* Remounts after a change, so the form never carries over. */}
          <SuspensionForm key={seller.status} sellerId={seller.user_id} suspended={suspended} />
        </CardBody>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Decision history" />
        <AuditTable entries={decisions} />
      </Card>
    </div>
  );
}
