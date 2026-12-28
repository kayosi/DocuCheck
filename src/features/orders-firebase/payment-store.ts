// Firestore side of automatic payment checking (the PaymentStore in
// src/features/payments/verification.ts).

import type { IncomingTransaction } from "@/features/payments/providers/types";
import type { PaymentStore, VerifyOutcome } from "@/features/payments/verification";
import { ms, type Deps } from "./engine";
import { recordProviderTransaction, verifyPendingPayment } from "./payments";

const BATCH = 100;

export function firestorePaymentStore(deps: Deps): PaymentStore {
  return {
    async listPending(provider) {
      const rows = await deps.store.query({
        collection: "payments",
        where: [["status", "pending"], ["provider", provider]],
        orderBy: ["createdAt", "desc"],
        limit: BATCH,
      });
      const out = [];
      for (const row of rows) {
        const order = await deps.store.get(`orders/${row.data.orderId as string}`);
        if (order) out.push({ id: row.path.split("/")[1]!, orderedAt: new Date(ms(order.createdAt)) });
      }
      return out;
    },
    /** One caller at a time may query the provider; the gap is kept across servers. */
    async claimSync(provider, intervalSeconds) {
      return deps.store.transaction(async (tx) => {
        const now = deps.now();
        const at = `providerSync/${provider}`;
        const state = await tx.get(at);
        if (state && ms(state.nextAllowedAt) > now.getTime()) return false;
        tx.set(at, {
          ...(state ?? {}),
          nextAllowedAt: new Date(now.getTime() + Math.max(intervalSeconds, 1) * 1000).toISOString(),
          lastAttemptAt: now.toISOString(),
        });
        return true;
      });
    },
    async saveRecord(provider, record: IncomingTransaction) {
      await recordProviderTransaction(deps, {
        provider, transactionId: record.transactionId, currency: record.currency, amount: record.amount,
        receiver: record.receiver, paidAt: record.paidAt.toISOString(), payerName: record.payerName ?? undefined,
      });
    },
    async finishSync(provider, result) {
      await deps.store.transaction(async (tx) => {
        const now = deps.now();
        const at = `providerSync/${provider}`;
        const state = (await tx.get(at)) ?? {};
        const retry = new Date(now.getTime() + (result.retryAfterSeconds ?? 0) * 1000).toISOString();
        tx.set(at, {
          ...state,
          lastSuccessAt: result.error ? (state.lastSuccessAt ?? null) : now.toISOString(),
          lastRecordCount: result.recordCount ?? state.lastRecordCount ?? null,
          lastError: result.error?.slice(0, 300) ?? null,
          nextAllowedAt: [state.nextAllowedAt as string | undefined, retry].filter(Boolean).sort().at(-1),
        });
      });
    },
    async verify(paymentId) {
      return (await verifyPendingPayment(deps, paymentId)) as VerifyOutcome;
    },
  };
}
