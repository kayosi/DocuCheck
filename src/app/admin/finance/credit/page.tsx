import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { TextField } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { findBuyers } from "@/features/finance/queries";
import { formatKes } from "@/lib/money";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Buyer credit" };

export default async function AdminCreditSearchPage({
  searchParams,
}: PageProps<"/admin/finance/credit">) {
  await requireRole("admin");
  const { q } = await searchParams;
  const search = typeof q === "string" ? q.trim() : "";
  const buyers = await findBuyers(search);

  return (
    <div className="space-y-6">
      <Link href="/admin/finance" className="inline-block py-1 text-sm font-semibold underline">
        Finance
      </Link>
      <PageHeader
        title="Buyer credit and refunds"
        description="Open a buyer to adjust credit, record a cash refund or add money you received."
      />
      <form
        method="get"
        role="search"
        className="flex max-w-lg flex-col gap-3 sm:flex-row sm:items-end"
      >
        <div className="grow">
          <TextField
            key={search}
            label="Find a buyer"
            name="q"
            type="search"
            maxLength={100}
            hint="Name, email address or phone number"
            defaultValue={search}
          />
        </div>
        <Button type="submit" variant="secondary">
          Search
        </Button>
      </form>
      <Card className="overflow-hidden">
        <CardHeader title={search ? "Matching buyers" : "Buyers with credit history"} />
        <DataTable
          caption="Buyers"
          rows={buyers}
          rowKey={(buyer) => buyer.buyer_id}
          empty={
            search ? (
              <EmptyState
                title="No buyer matches"
                description="Check the spelling, or search by email address."
              />
            ) : (
              <EmptyState
                title="No credit activity yet"
                description="Search to open any buyer's account."
              />
            )
          }
          columns={[
            {
              header: "Buyer",
              cell: (b) => (
                <Link
                  href={`/admin/finance/credit/${b.buyer_id}`}
                  className="font-semibold underline"
                >
                  {b.full_name || "Unnamed buyer"}
                </Link>
              ),
            },
            { header: "Email", cell: (b) => <span className="break-all">{b.email}</span> },
            { header: "Phone", nowrap: true, cell: (b) => b.phone || "None" },
            {
              header: "Credit",
              align: "right",
              nowrap: true,
              cell: (b) => formatKes(b.balance_kes_cents),
            },
          ]}
        />
      </Card>
    </div>
  );
}
