import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { CheckTypeToggle, CreateCheckTypeForm } from "@/features/catalog/components/check-type-forms";
import { listCheckTypes } from "@/features/catalog/queries";
import { REPORT_KIND_LABELS } from "@/features/catalog/reports";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Check types" };

export default async function AdminCheckTypesPage() {
  await requireRole("admin");
  const checkTypes = await listCheckTypes();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Check types"
        description="The checks you offer. Sellers propose a rate for each one."
      />
      <Card className="overflow-hidden">
        <DataTable
          caption="Check types"
          rows={checkTypes}
          rowKey={(type) => type.id}
          empty={
            <EmptyState
              title="No check types yet"
              description="Add one below. Sellers cannot apply until at least one exists."
            />
          }
          columns={[
            { header: "Name", cell: (type) => type.name },
            {
              header: "Required uploads",
              cell: (type) =>
                type.required_report_kinds.map((kind) => REPORT_KIND_LABELS[kind]).join(", "),
            },
            {
              header: "Status",
              cell: (type) => (
                <StatusBadge
                  status={
                    type.is_active
                      ? { label: "Available", tone: "success" }
                      : { label: "Retired", tone: "neutral" }
                  }
                />
              ),
            },
            {
              header: "Change",
              cell: (type) => (
                <CheckTypeToggle
                  serviceTypeId={type.id}
                  name={type.name}
                  isActive={type.is_active}
                />
              ),
            },
          ]}
        />
      </Card>
      <Card>
        <CardHeader title="Add a check type" />
        <CardBody>
          <CreateCheckTypeForm />
        </CardBody>
      </Card>
    </div>
  );
}
