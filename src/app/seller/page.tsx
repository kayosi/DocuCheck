import { Alert } from "@/components/ui/alert";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { SummaryStrip } from "@/components/ui/summary-strip";
import { requireRole } from "@/features/auth/session";
import { SellerJobsTable } from "@/features/orders/components/seller-jobs-table";
import { countActiveSellerJobs, listSellerJobs } from "@/features/orders/queries";
import { MAX_ACTIVE_JOBS_PER_SELLER } from "@/features/orders/status";
import { getSellerProfile } from "@/features/sellers/queries";
import { SELLER_STATUS } from "@/features/sellers/status";
import { formatMinutes } from "@/lib/dates";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Overview" };

export default async function SellerOverviewPage() {
  const viewer = await requireRole("seller");
  const [profile, activeJobs, recent] = await Promise.all([
    getSellerProfile(viewer.id),
    countActiveSellerJobs(viewer.id),
    listSellerJobs(viewer.id, 5),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader title={viewer.fullName ? `Hello, ${viewer.fullName}` : "Overview"} />

      {!profile ? (
        <Alert tone="warning" title="Checker setup is incomplete">
          Your checker record has not been created. Contact the administrator.
        </Alert>
      ) : profile.status === "suspended" ? (
        <Alert tone="danger" title="Your checker account is suspended">
          {profile.suspension_reason} You cannot book files or open documents until the
          administrator lifts the suspension.
        </Alert>
      ) : null}

      <SummaryStrip
        items={[
          {
            label: "Checker status",
            value: profile ? <StatusBadge status={SELLER_STATUS[profile.status]} /> : "Not set up",
          },
          { label: "Active jobs", value: `${activeJobs} of ${MAX_ACTIVE_JOBS_PER_SELLER}` },
          {
            label: "Delivery time",
            value: profile?.delivery_minutes
              ? formatMinutes(profile.delivery_minutes)
              : "Not set",
          },
        ]}
      />

      <Card>
        <CardHeader title="Work pool" />
        <EmptyState
          title="The work pool is not open yet"
          description="Paid files that you are eligible to book will be listed here."
        />
      </Card>

      <Card>
        <CardHeader title="Recent jobs" />
        <SellerJobsTable jobs={recent} />
      </Card>
    </div>
  );
}
