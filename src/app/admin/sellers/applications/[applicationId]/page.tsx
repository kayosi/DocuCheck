import Link from "next/link";
import { notFound } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { textLinkStyles } from "@/features/auth/components/auth-card";
import { requireRole } from "@/features/auth/session";
import { ReviewApplicationForm } from "@/features/sellers/components/admin-forms";
import { ApplicationDetails } from "@/features/sellers/components/application-details";
import { DoneNotice } from "@/features/sellers/components/done-notice";
import { RatesTable } from "@/features/sellers/components/rates-table";
import {
  getAccountContact,
  getApplication,
  hasBuyerActivity,
  listSellerRates,
} from "@/features/sellers/queries";
import { APPLICATION_STATUS } from "@/features/sellers/status";
import { formatDateTime } from "@/lib/dates";
import { uuidSchema } from "@/lib/validation";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Seller application" };

export default async function ApplicationReviewPage({
  params,
  searchParams,
}: PageProps<"/admin/sellers/applications/[applicationId]">) {
  await requireRole("admin");
  const id = uuidSchema.safeParse((await params).applicationId);
  if (!id.success) notFound();
  const application = await getApplication(id.data);
  if (!application) notFound();

  const pending = application.status === "pending";
  const [contact, rates, buyerActivity, { done }] = await Promise.all([
    getAccountContact(application.user_id),
    listSellerRates(application.user_id),
    hasBuyerActivity(application.user_id),
    searchParams,
  ]);
  const accountEligible =
    application.applicant?.status === "active" &&
    application.applicant.role === "buyer" &&
    !buyerActivity;

  return (
    <div className="space-y-6">
      <div>
        <p className="mb-2 text-sm">
          <Link href="/admin/sellers" className={textLinkStyles}>
            Back to sellers
          </Link>
        </p>
        <PageHeader title={application.applicant?.full_name || "Unnamed applicant"} />
      </div>
      <DoneNotice done={done} />

      <Card>
        <CardHeader
          title="Application"
          action={<StatusBadge status={APPLICATION_STATUS[application.status]} />}
        />
        <CardBody>
          <ApplicationDetails
            application={application}
            extra={[
              { label: "Sign-in email", value: contact.email ?? "None" },
              { label: "Sign-in phone", value: contact.phone ?? "None" },
              ...(application.reviewed_at
                ? [
                    {
                      label: "Reviewed (EAT)",
                      value: formatDateTime(application.reviewed_at),
                    },
                    { label: "Note to applicant", value: application.review_note || "None" },
                  ]
                : []),
            ]}
          />
        </CardBody>
      </Card>

      {pending ? (
        <>
          <Card className="overflow-hidden">
            <CardHeader
              title="Proposed rates"
              description="After approving the application, approve or reject each rate separately."
            />
            <RatesTable rates={rates.filter((rate) => rate.status === "proposed")} />
          </Card>
          <Card>
            <CardHeader title="Decision" />
            <CardBody className="space-y-4">
              {!accountEligible ? (
                <Alert tone="warning">
                  This account cannot be approved: it is suspended or has buyer orders or credit.
                  You can still reject the application.
                </Alert>
              ) : null}
              <ReviewApplicationForm applicationId={application.id} />
            </CardBody>
          </Card>
        </>
      ) : application.status === "approved" ? (
        <p>
          <Link href={`/admin/sellers/${application.user_id}`} className={textLinkStyles}>
            Open this checker&rsquo;s record
          </Link>
        </p>
      ) : null}
    </div>
  );
}
