import { AutoRefresh } from "@/components/ui/auto-refresh";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/features/auth/session";
import { BookingBlocked } from "@/features/booking/components/booking-status";
import { OpenJobList } from "@/features/booking/components/open-job-list";
import { runDeadlineSweep } from "@/features/booking/deadlines.server";
import { getBookingStatus, listOpenJobs } from "@/features/booking/queries";
import { MAX_ACTIVE_JOBS_PER_SELLER } from "@/features/orders/status";
import { requireActiveChecker } from "@/features/sellers/gate";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Open files" };

export default async function SellerPoolPage() {
  const viewer = await requireRole("seller");
  await requireActiveChecker(viewer.id);
  // In case the scheduler is late: nobody should see a pool that is out of date.
  await runDeadlineSweep();
  const [status, jobs] = await Promise.all([getBookingStatus(), listOpenJobs()]);

  return (
    <div className="space-y-6">
      <AutoRefresh seconds={20} />
      <PageHeader
        title="Open files"
        description={`You hold ${status.activeJobs} of ${MAX_ACTIVE_JOBS_PER_SELLER} active jobs. The document opens after you book.`}
      />
      {status.blocker ? (
        <BookingBlocked blocker={status.blocker} />
      ) : (
        <Card className="overflow-hidden">
          <OpenJobList jobs={jobs} usualMinutes={status.deliveryMinutes} />
        </Card>
      )}
    </div>
  );
}
