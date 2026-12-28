// Payment instructions for an order: one current request per payment currency, a
// snapshot of the amount and where to send it. Requests are never edited; a
// changed amount or a retired method supersedes them (port of open_payment_requests).

import { kesCentsToUsdt } from "@/lib/money";
import { newId } from "@/lib/store/keys";
import type { Tx } from "@/lib/store/types";

/** The decimal text of an amount in `currency`, as stored on a request. */
export function amountText(currency: string, settlesKesCents: number, kesPerUsdt: string): string {
  return currency === "KES" ? (settlesKesCents / 100).toFixed(2) : kesCentsToUsdt(settlesKesCents, kesPerUsdt);
}

export async function prepareOpenRequests(
  tx: Tx,
  input: { orderId: string; buyerId: string; outstandingKesCents: number; kesPerUsdt: string; at: string },
): Promise<{ apply(): void }> {
  const current = await tx.query({
    collection: "paymentRequests",
    where: [["orderId", input.orderId], ["supersededAt", null]],
  });
  const methods =
    input.outstandingKesCents > 0 || current.length > 0
      ? await tx.query({ collection: "paymentMethods", where: [["retired", false]], limit: 10 })
      : [];
  const live = new Set(methods.map((m) => m.path.split("/")[1]!));
  const keep = current.filter(
    (r) => r.data.settlesKesCents === input.outstandingKesCents && live.has(r.data.paymentMethodId as string),
  );
  const stale = current.filter((r) => !keep.includes(r));
  const haveCurrency = new Set(keep.map((r) => r.data.currency as string));

  return {
    apply: () => {
      for (const r of stale) tx.update(r.path, { supersededAt: input.at });
      if (input.outstandingKesCents <= 0) return;
      for (const m of methods) {
        const currency = m.data.currency as string;
        if (haveCurrency.has(currency)) continue;
        haveCurrency.add(currency);
        tx.create(`paymentRequests/${newId()}`, {
          orderId: input.orderId,
          buyerId: input.buyerId,
          paymentMethodId: m.path.split("/")[1],
          provider: (m.data.provider as string) ?? "manual",
          methodName: m.data.name,
          currency,
          receiver: m.data.receiver,
          instructions: (m.data.instructions as string) ?? "",
          settlesKesCents: input.outstandingKesCents,
          kesPerUsdt: input.kesPerUsdt,
          amount: amountText(currency, input.outstandingKesCents, input.kesPerUsdt),
          createdAt: input.at,
          supersededAt: null,
        });
      }
    },
  };
}
