import Link from "next/link";

import { buttonStyles } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/features/auth/session";
import { listCheckTypes } from "@/features/catalog/queries";
import { NewOrderForm } from "@/features/orders/components/new-order-form";
import { orderableChecks } from "@/features/orders/ordering";
import {
  getCurrentExchangeRate,
  listCurrentPrices,
  listPaymentMethods,
} from "@/features/pricing/queries";
import { formatRate } from "@/features/pricing/rules";
import { publicEnv } from "@/lib/env/public";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "New order" };

export default async function NewOrderPage() {
  await requireRole("buyer");
  const [checkTypes, prices, rate, methods] = await Promise.all([
    listCheckTypes({ activeOnly: true }),
    listCurrentPrices(),
    getCurrentExchangeRate(),
    listPaymentMethods(),
  ]);
  const checks = rate ? orderableChecks(checkTypes, prices, rate.kes_per_usdt) : [];

  return (
    <>
      <PageHeader
        title="New order"
        description="Upload a document, choose a check and a deadline, and see the price before you commit."
      />
      {rate && checks.length > 0 && methods.length > 0 ? (
        <NewOrderForm
          checks={checks}
          exchangeRateId={rate.id}
          rateLabel={`At 1 USDT = KES ${formatRate(rate.kes_per_usdt)}`}
          apiKey={publicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}
        />
      ) : (
        <Card>
          <EmptyState
            title="Ordering is not open yet"
            description="Prices and payment details are still being set up. Please check back soon."
            action={
              <Link href="/buyer/orders" className={buttonStyles({ variant: "secondary" })}>
                View your orders
              </Link>
            }
          />
        </Card>
      )}
    </>
  );
}
