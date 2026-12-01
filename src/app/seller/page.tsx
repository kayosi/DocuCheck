import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonStyles } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { SummaryStrip } from "@/components/ui/summary-strip";
import { requireRole } from "@/features/auth/session";
import { ActiveJobList } from "@/features/booking/components/job-list";
import { runDeadlineSweep } from "@/features/booking/deadlines.server";
import { getBookingStatus, listOwnJobs } from "@/features/booking/queries";
import { MISSED_DEADLINE_LIMIT } from "@/features/booking/rules";
import { MAX_ACTIVE_JOBS_PER_SELLER } from "@/features/orders/status";
import { sellerPermissions } from "@/features/sellers/permissions";
import { getSellerProfile, listSellerRates } from "@/features/sellers/queries";
import { SELLER_STATUS } from "@/features/sellers/status";
import { formatDateTime, formatMinutes } from "@/lib/dates";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Overview" };

export default async function SellerOverviewPage() {
  const viewer = await requireRole("seller");
  await runDeadlineSweep();
  const [profile, rates, booking, jobs] = await Promise.all([
    getSellerProfile(viewer.id),
    listSellerRates(viewer.id),
    getBookingStatus(),
    listOwnJobs(),
  ]);
  const active = jobs.filter((job) => !job.release_reason && job.order_status === "assigned");
  const title = viewer.fullName ? `Hello, ${viewer.fullName}` : "Overview";

  if (!profile) {
    return (
      <div className="space-y-6">
        <PageHeader title={title} />
        <Alert tone="warning" title="You are not approved as a checker">
          There is no approval on record for this account, so checker features are closed. Contact
          the administrator.
        </Alert>
      </div>
    );
  }

  const approved = rates.filter((rate) => rate.status === "approved").length;
  const waiting = rates.filter((rate) => rate.status === "proposed").length;
  const permissions = sellerPermissions({
    status: profile.status,
    deliveryMinutes: profile.delivery_minutes,
    approvedRates: approved,
  });

  return (
    <div className="space-y-6">
      <PageHeader title={title} />

      {profile.status === "suspended" ? (
        <Alert tone="danger" title="Your checker account is suspended">
          <p className="whitespace-pre-line">{profile.suspension_reason}</p>
          {profile.suspended_at ? (
            <p className="mt-1">Suspended {formatDateTime(profile.suspended_at)} EAT.</p>
          ) : null}
        </Alert>
      ) : null}

      <SummaryStrip
        items={[
          {
            label: "Checker status",
            value: <StatusBadge status={SELLER_STATUS[profile.status]} />,
            hint: `Approved ${formatDateTime(profile.approved_at)} EAT`,
          },
          { label: "Active jobs", value: `${booking.activeJobs} of ${MAX_ACTIVE_JOBS_PER_SELLER}` },
          {
            label: "Missed uploads today",
            value: booking.missedToday,
            hint: `${MISSED_DEADLINE_LIMIT} in a day suspend your account`,
          },
          {
            label: "Approved rates",
            value: approved,
            hint: waiting > 0 ? `${waiting} awaiting approval` : undefined,
          },
          {
            label: "Delivery time",
            value: profile.delivery_minutes
              ? formatMinutes(profile.delivery_minutes)
              : "Not set",
          },
        ]}
      />

      {profile.status === "active" ? (
        <Card className="overflow-hidden">
          <CardHeader
            title="Active jobs"
            action={
              <Link href="/seller/jobs" className={buttonStyles({ variant: "secondary", size: "sm" })}>
                All my jobs
              </Link>
            }
          />
          <ActiveJobList jobs={active} />
        </Card>
      ) : null}

      <Card>
        <CardHeader
          title="What you can do now"
          action={
            profile.status === "active" ? (
              <Link href="/seller/rates" className={buttonStyles({ variant: "secondary", size: "sm" })}>
                Manage rates
              </Link>
            ) : null
          }
        />
        <ul className="divide-y divide-line">
          {permissions.map((permission) => (
            <li
              key={permission.label}
              className="flex items-start justify-between gap-4 px-4 py-3 sm:px-6"
            >
              <div>
                <p className="font-semibold">{permission.label}</p>
                <p className="text-sm text-ink-muted">{permission.detail}</p>
              </div>
              <Badge tone={permission.allowed ? "success" : "neutral"}>
                {permission.allowed ? "Allowed" : "Not yet"}
              </Badge>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
