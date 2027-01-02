import "server-only";

import { logger } from "@/lib/logger";

import { readPaymentConfig,type PaymentConfig } from "./config";
import { createBinancePayProvider } from "./providers/binance-pay";
import {
checkPendingPayments,
type CheckSummary,
type PaymentStore
} from "./verification";

/** The most pending payments one check works through. */

export const paymentConfig = (): PaymentConfig => readPaymentConfig(process.env);

/** The database through the service role: only these system functions. */
async function databaseStore(): Promise<PaymentStore> {
  const [{ firestorePaymentStore }, { orderDeps }] = await Promise.all([
    import("../orders-firebase/payment-store"),
    import("../orders-firebase/runtime"),
  ]);
  return firestorePaymentStore(orderDeps());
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
