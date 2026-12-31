import { Alert } from "@/components/ui/alert";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/features/auth/session";
import { ImportForm } from "@/features/migration/import-form";
import { backend } from "@/lib/backend";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Carry over data" };

export default async function AdminMigrationPage() {
  await requireRole("admin");
  const ready = backend() === "firebase" && process.env.MIGRATION_ENABLED === "true";
  return (
    <>
      <PageHeader title="Carry over data" description="One-time import of people, checkers, prices, rates and website credit from the old site." />
      {ready ? (
        <Card>
          <CardHeader title="Import file" />
          <CardBody>
            <ImportForm />
          </CardBody>
        </Card>
      ) : (
        <Alert tone="info">
          This page is off. It works only on the Firebase site while MIGRATION_ENABLED is set to true. Follow the cut-over runbook, and switch it off again afterwards.
        </Alert>
      )}
    </>
  );
}
