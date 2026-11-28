import { Alert } from "@/components/ui/alert";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/features/auth/session";
import { listCheckTypes } from "@/features/catalog/queries";
import { DeliveryTimeForm, ProposeRateForm } from "@/features/sellers/components/rate-forms";
import { RatesTable } from "@/features/sellers/components/rates-table";
import { requireActiveChecker } from "@/features/sellers/gate";
import { listSellerRates } from "@/features/sellers/queries";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Rates" };

export default async function SellerRatesPage() {
  const viewer = await requireRole("seller");
  const profile = await requireActiveChecker(viewer.id);
  const [rates, checkTypes] = await Promise.all([
    listSellerRates(viewer.id),
    listCheckTypes({ activeOnly: true }),
  ]);
  const hasApproved = rates.some((rate) => rate.status === "approved");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Rates and delivery time"
        description="What you are paid for each check, and how quickly you deliver."
      />
      {!hasApproved ? (
        <Alert tone="info">
          You have no approved rate yet. You need one before you can book files.
        </Alert>
      ) : null}
      <Card className="overflow-hidden">
        <CardHeader title="Your rates" description="Your 200 most recent." />
        <RatesTable rates={rates} />
      </Card>
      <Card>
        <CardHeader title="Propose a rate" />
        {checkTypes.length === 0 ? (
          <EmptyState
            title="No check types available"
            description="The administrator has not opened any check types."
          />
        ) : (
          <CardBody>
            <ProposeRateForm checkTypes={checkTypes} />
          </CardBody>
        )}
      </Card>
      <Card>
        <CardHeader title="Delivery time" />
        <CardBody>
          <DeliveryTimeForm minutes={profile.delivery_minutes} />
        </CardBody>
      </Card>
    </div>
  );
}
