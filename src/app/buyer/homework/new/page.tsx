import { Card, CardBody } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/features/auth/session";
import { NewRequestForm } from "@/features/homework/components/new-request-form";
import { publicEnv } from "@/lib/env/public";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "New homework request" };

export default async function NewHomeworkPage() {
  await requireRole("buyer");
  return (
    <>
      <PageHeader
        title="New homework request"
        description="Tell us what you need. We reply with a price, or negotiate yours."
      />
      <Card>
        <CardBody>
          <NewRequestForm apiKey={publicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY} />
        </CardBody>
      </Card>
    </>
  );
}
