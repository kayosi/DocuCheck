import { formatKes, formatUsdt, kesCentsToUsdt } from "@/lib/money";
import { rateString } from "@/features/pricing/rules";

import type { listCheckTypes } from "@/features/catalog/queries";
import type { listCurrentPrices } from "@/features/pricing/queries";
import type { OrderableCheck } from "./components/new-order-form";

/** Active check types that have at least one price, with amounts ready to show. */
export function orderableChecks(
  checkTypes: Awaited<ReturnType<typeof listCheckTypes>>,
  prices: Awaited<ReturnType<typeof listCurrentPrices>>,
  kesPerUsdt: number,
): OrderableCheck[] {
  return checkTypes.flatMap((type) => {
    const options = prices
      .filter((price) => price.service_type_id === type.id)
      .sort((a, b) => a.turnaround_minutes - b.turnaround_minutes)
      .map((price) => ({
        priceId: price.id,
        minutes: price.turnaround_minutes,
        kes: formatKes(price.price_kes_cents),
        usdt: formatUsdt(kesCentsToUsdt(price.price_kes_cents, rateString(kesPerUsdt))),
      }));
    if (!type.is_active || options.length === 0) return [];
    return [
      {
        id: type.id,
        name: type.name,
        description: type.description,
        requiredKinds: type.required_report_kinds,
        options,
      },
    ];
  });
}
