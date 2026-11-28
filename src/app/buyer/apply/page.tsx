import { Alert } from "@/components/ui/alert";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireRole } from "@/features/auth/session";
import { listCheckTypes } from "@/features/catalog/queries";
import { ApplicationDetails } from "@/features/sellers/components/application-details";
import { ApplicationForm } from "@/features/sellers/components/application-form";
import { DoneNotice } from "@/features/sellers/components/done-notice";
import { RatesTable } from "@/features/sellers/components/rates-table";
import { WithdrawForm } from "@/features/sellers/components/withdraw-form";
import { getLatestApplication, hasBuyerActivity, listSellerRates } from "@/features/sellers/queries";
import { APPLICATION_STATUS } from "@/features/sellers/status";
import { formatDateTime } from "@/lib/dates";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Become a checker" };

export default async function BuyerApplyPage({ searchParams }: PageProps<"/buyer/apply">) {
  const viewer = await requireRole("buyer");
  const { done } = await searchParams;
  const [application, rates, checkTypes, blocked] = await Promise.all([
    getLatestApplication(viewer.id),
    listSellerRates(viewer.id),
    listCheckTypes({ activeOnly: true }),
    hasBuyerActivity(viewer.id),
  ]);
  const pending = application?.status === "pending";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Become a checker"
        description="Apply to check documents for buyers. Checker features open only after an administrator approves you."
      />
      <DoneNotice done={done} />

      {application ? (
        <Card className="overflow-hidden">
          <CardHeader
            title="Your latest application"
            action={<StatusBadge status={APPLICATION_STATUS[application.status]} />}
          />
          <CardBody className="space-y-5">
            {application.status === "rejected" ? (
              <Alert tone="danger" title="Your application was not approved">
                {application.review_note}
                {application.reviewed_at
                  ? ` (${formatDateTime(application.reviewed_at)} EAT)`
                  : null}
              </Alert>
            ) : null}
            <ApplicationDetails application={application} />
            {pending ? <WithdrawForm /> : null}
          </CardBody>
        </Card>
      ) : null}

      {pending ? (
        <Card className="overflow-hidden">
          <CardHeader
            title="Rates you proposed"
            description="They are reviewed after your application is approved."
          />
          <RatesTable rates={rates.filter((rate) => rate.status === "proposed")} />
        </Card>
      ) : (
        <Card>
          <CardHeader title={application ? "Apply again" : "Your application"} />
          {blocked ? (
            <EmptyState
              title="This account cannot become a checker"
              description="It has orders or website credit as a buyer. To work as a checker, create a separate account."
            />
          ) : checkTypes.length === 0 ? (
            <EmptyState
              title="Applications are not open yet"
              description="No check types are available to propose rates for. Try again later."
            />
          ) : (
            <CardBody>
              <ApplicationForm checkTypes={checkTypes} defaultPhone={viewer.phone ?? ""} />
            </CardBody>
          )}
        </Card>
      )}
    </div>
  );
}
