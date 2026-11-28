import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/features/auth/session";
import { SellerJobsTable } from "@/features/orders/components/seller-jobs-table";
import { LIST_LIMIT, listSellerJobs } from "@/features/orders/queries";
import { requireActiveChecker } from "@/features/sellers/gate";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "My jobs" };

export default async function SellerJobsPage() {
  const viewer = await requireRole("seller");
  await requireActiveChecker(viewer.id);
  const jobs = await listSellerJobs(viewer.id);

  return (
    <>
      <PageHeader title="My jobs" description={`Your ${LIST_LIMIT} most recent jobs.`} />
      <Card className="overflow-hidden">
        <SellerJobsTable jobs={jobs} />
      </Card>
    </>
  );
}
