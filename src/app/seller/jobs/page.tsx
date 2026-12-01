import { AutoRefresh } from "@/components/ui/auto-refresh";
import { Card, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/features/auth/session";
import { ActiveJobList, JobHistoryTable } from "@/features/booking/components/job-list";
import { runDeadlineSweep } from "@/features/booking/deadlines.server";
import { listOwnJobs } from "@/features/booking/queries";
import { requireActiveChecker } from "@/features/sellers/gate";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "My jobs" };

export default async function SellerJobsPage() {
  const viewer = await requireRole("seller");
  await runDeadlineSweep();
  // After the check, which may just have suspended this checker.
  await requireActiveChecker(viewer.id);
  const jobs = await listOwnJobs();
  const active = jobs.filter((job) => !job.release_reason && job.order_status === "assigned");
  const earlier = jobs.filter((job) => !active.includes(job));

  return (
    <div className="space-y-6">
      <AutoRefresh seconds={30} />
      <PageHeader title="My jobs" />
      <Card className="overflow-hidden">
        <CardHeader title="Active" />
        <ActiveJobList jobs={active} />
      </Card>
      <Card className="overflow-hidden">
        <CardHeader title="Earlier" description="From your 50 most recent jobs." />
        <JobHistoryTable jobs={earlier} />
      </Card>
    </div>
  );
}
