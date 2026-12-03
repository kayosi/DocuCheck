import { Download } from "lucide-react";

import { Alert } from "@/components/ui/alert";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { buttonStyles } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { DoneNotice } from "@/components/ui/done-notice";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/features/auth/session";
import { listPendingScans } from "@/features/chat/queries";
import { formatBytes } from "@/features/documents/rules";
import { orderReference } from "@/features/orders/status";
import { ScanForm } from "@/features/scans/scan-form";
import { formatDateTime } from "@/lib/dates";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Scans" };

const KIND_LABEL: Record<string, string> = {
  document: "Buyer document",
  report: "Checker report",
  chat: "Chat attachment",
};

export default async function AdminScansPage({ searchParams }: PageProps<"/admin/scans">) {
  await requireRole("admin");
  const [items, { done }] = await Promise.all([listPendingScans(), searchParams]);
  return (
    <div className="space-y-6">
      <AutoRefresh seconds={30} />
      <PageHeader
        title="Security scans"
        description="Files waiting for a malware scan. Nothing reaches a checker or a buyer until it is clean."
      />
      <DoneNotice done={done} />
      <Alert tone="warning" title="No automatic scanner is connected">
        Download each file, scan it with your own tool on a safe computer, then record the result.
        A connected scanner would do this without waiting for you. See docs/DELIVERY.md.
      </Alert>
      {items.length === 0 ? (
        <EmptyState title="Nothing waiting" description="Every file has been scanned." />
      ) : (
        <ul className="space-y-4">
          {items.map((item) => (
            <li key={`${item.kind}-${item.item_id}`}>
              <Card>
                <CardBody className="space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold">
                        {KIND_LABEL[item.kind] ?? item.kind}, {orderReference(item.order_number)}
                      </p>
                      <p className="text-sm break-all text-ink-muted">
                        {item.original_filename}, {formatBytes(item.size_bytes)}
                        {item.waiting_since
                          ? `, waiting since ${formatDateTime(item.waiting_since)} (EAT)`
                          : ""}
                      </p>
                    </div>
                    {/* A plain link: prefetching would create download links nobody asked for. */}
                    <a
                      href={`/admin/files/${item.kind}/${item.item_id}`}
                      className={buttonStyles({ variant: "secondary" })}
                    >
                      <Download aria-hidden className="size-4" />
                      Download
                    </a>
                  </div>
                  <ScanForm kind={item.kind} itemId={item.item_id} />
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
