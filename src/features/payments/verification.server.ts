import "server-only";

import { backend } from "@/lib/backend";
import { unwrap } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

import { readPaymentConfig, type PaymentConfig } from "./config";
import { createBinancePayProvider } from "./providers/binance-pay";
import {
  checkPendingPayments,
  type CheckSummary,
  type PaymentStore,
  type VerifyOutcome,
} from "./verification";

/** The most pending payments one check works through. */
const BATCH = 100;

export const paymentConfig = (): PaymentConfig => readPaymentConfig(process.env);

/** The database through the service role: only these system functions. */
async function databaseStore(): Promise<PaymentStore> {
  if (backend() === "firebase") {
    const [{ firestorePaymentStore }, { orderDeps }] = await Promise.all([
      import("../orders-firebase/payment-store"),
      import("../orders-firebase/runtime"),
    ]);
    return firestorePaymentStore(orderDeps());
  }
  const admin = createSupabaseAdminClient();
  return {
    async listPending(provider) {
      const rows = unwrap(
        "list pending payments",
        await admin
          .from("payments")
          .select("id, orders!inner ( created_at )")
          .eq("status", "pending")
          .eq("provider", provider)
          // Newest first, so a backlog of unfindable ids cannot hold up new payments.
          .order("created_at", { ascending: false })
          .limit(BATCH),
      );
      return rows.map((row) => ({ id: row.id, orderedAt: new Date(row.orders.created_at) }));
    },
    async claimSync(provider, intervalSeconds) {
      return unwrap(
        "claim provider sync",
        await admin.rpc("claim_provider_sync", {
          p_provider: provider,
          p_interval_seconds: intervalSeconds,
        }),
      );
    },
    async saveRecord(provider, record) {
      unwrap(
        "record provider transaction",
        await admin.rpc("record_provider_transaction", {
          p_provider: provider,
          p_transaction_id: record.transactionId,
          p_currency: record.currency,
          // Passed as text so PostgreSQL reads every decimal exactly.
          p_amount: record.amount as unknown as number,
          p_receiver: record.receiver,
          p_paid_at: record.paidAt.toISOString(),
          p_payer_name: record.payerName ?? undefined,
        }),
      );
    },
    async finishSync(provider, result) {
      unwrap(
        "finish provider sync",
        await admin.rpc("finish_provider_sync", {
          p_provider: provider,
          p_record_count: result.recordCount,
          p_error: result.error?.slice(0, 300),
          p_retry_after_seconds: result.retryAfterSeconds,
        }),
      );
    },
    async verify(paymentId) {
      return unwrap(
        "verify payment",
        await admin.rpc("verify_pending_payment", { p_payment_id: paymentId }),
      ) as VerifyOutcome;
    },
  };
}

/**
 * Checks pending payments now. Safe to call from anywhere and as often as
 * wanted: provider calls are throttled and verification is idempotent. Never
 * throws, because the caller's own work has already succeeded.
 */
export async function runPaymentCheck(): Promise<CheckSummary | null> {
  try {
    const config = paymentConfig();
    if (config.problem) logger.warn("Payment checking is manual", { problem: config.problem });
    const summary = await checkPendingPayments({
      mode: config.mode,
      provider: config.credentials ? createBinancePayProvider(config.credentials) : null,
      store: await databaseStore(),
      onError: (message, error) => logger.error(message, { error }),
    });
    if (summary.sync === "failed" || summary.errors > 0) {
      logger.warn("Payment check had problems", {
        sync: summary.sync,
        errors: summary.errors,
        detail: summary.message,
      });
    }
    return summary;
  } catch (error) {
    logger.error("Payment check failed", { error });
    return null;
  }
}
