import Link from "next/link";

import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable } from "@/components/ui/table";
import { textLinkStyles } from "@/features/auth/components/auth-card";
import { formatDateTime } from "@/lib/dates";

import type { listApplications } from "../queries";
import { APPLICATION_STATUS } from "../status";
import type { ReactNode } from "react";

type Row = Awaited<ReturnType<typeof listApplications>>[number];

export function ApplicationsTable({
  caption,
  applications,
  empty,
}: {
  caption: string;
  applications: Row[];
  empty: ReactNode;
}) {
  return (
    <DataTable
      caption={caption}
      rows={applications}
      rowKey={(application) => application.id}
      empty={empty}
      columns={[
        {
          header: "Applicant",
          cell: (row) => (
            <Link href={`/admin/sellers/applications/${row.id}`} className={textLinkStyles}>
              {row.applicant?.full_name || "Unnamed"}
            </Link>
          ),
        },
        { header: "Phone", nowrap: true, cell: (row) => row.phone },
        { header: "Applied (EAT)", nowrap: true, cell: (row) => formatDateTime(row.created_at) },
        { header: "Status", cell: (row) => <StatusBadge status={APPLICATION_STATUS[row.status]} /> },
      ]}
    />
  );
}
