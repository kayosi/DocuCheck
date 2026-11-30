import type { VerificationMode } from "./config";
import type { IncomingTransaction, PaymentProvider } from "./providers/types";

// Checking payments: fetch the provider's records, save them, and (in automatic
// mode) ask the database to compare each pending payment with them. Nothing here
// changes an order; the database settles it after a match.

/** What the database says about one payment. */
export type VerifyOutcome =
  | "released"
  | "settled"
  | "cancelled_late"
  | "mismatch"
  | "already_used"
  | "not_found"
  | "unchanged"
  | "unfunded";

export type PendingPayment = { id: string; orderedAt: Date };

export interface PaymentStore {
  /** Pending payments a provider's records could verify. */
  listPending(provider: PaymentProvider["id"]): Promise<PendingPayment[]>;
  /** True if this caller may query the provider now. */
  claimSync(provider: PaymentProvider["id"], intervalSeconds: number): Promise<boolean>;
  saveRecord(provider: PaymentProvider["id"], record: IncomingTransaction): Promise<void>;
  finishSync(
    provider: PaymentProvider["id"],
    result: { recordCount?: number; error?: string; retryAfterSeconds?: number },
  ): Promise<void>;
  verify(paymentId: string): Promise<VerifyOutcome>;
}

export type CheckSummary = {
  mode: VerificationMode;
  pending: number;
  /** "skipped": asked too recently. "failed": the provider could not be read. */
  sync: "done" | "partial" | "skipped" | "failed" | "not_needed";
  records: number;
  outcomes: Record<string, VerifyOutcome>;
  /** Payments whose check raised an error. They stay pending. */
  errors: number;
  message: string | null;
};

/** The shortest gap between two calls to the provider, across all servers. */
export const SYNC_INTERVAL_SECONDS = 20;
/** Allowance for the difference between the provider's clock and ours. */
const CLOCK_MARGIN_MS = 5 * 60 * 1000;

export async function checkPendingPayments({
  mode,
  provider,
  store,
  now = () => new Date(),
  onError = () => {},
}: {
  mode: VerificationMode;
  provider: PaymentProvider | null;
  store: PaymentStore;
  now?: () => Date;
  onError?: (message: string, error: unknown) => void;
}): Promise<CheckSummary> {
  const summary: CheckSummary = {
    mode,
    pending: 0,
    sync: "not_needed",
    records: 0,
    outcomes: {},
    errors: 0,
    message: null,
  };
  if (mode === "manual" || !provider) return summary;

  const pending = await store.listPending(provider.id);
  summary.pending = pending.length;
  if (pending.length === 0) return summary;

  if (!(await store.claimSync(provider.id, SYNC_INTERVAL_SECONDS))) {
    summary.sync = "skipped";
  } else {
    const oldest = Math.min(...pending.map((payment) => payment.orderedAt.getTime()));
    const to = new Date(now().getTime() + CLOCK_MARGIN_MS);
    try {
      const result = await provider.listIncoming({
        from: new Date(oldest - CLOCK_MARGIN_MS),
        to,
      });
      if (result.ok) {
        for (const record of result.transactions) {
          try {
            await store.saveRecord(provider.id, record);
            summary.records += 1;
          } catch (error) {
            summary.errors += 1;
            onError("A payment record could not be saved", error);
          }
        }
        summary.sync = result.complete ? "done" : "partial";
        const notes = [
          result.complete ? null : "Only part of the history could be read.",
          result.skipped > 0
            ? `${result.skipped} incoming entries lacked details and were ignored.`
            : null,
        ].filter(Boolean);
        summary.message = notes.join(" ") || null;
        await store.finishSync(provider.id, {
          recordCount: result.transactions.length,
          error: summary.message ?? undefined,
        });
      } else {
        summary.sync = "failed";
        summary.message = result.message;
        await store.finishSync(provider.id, {
          error: result.message,
          retryAfterSeconds: result.retryAfterSeconds,
        });
      }
    } catch (error) {
      summary.sync = "failed";
      summary.message = "The payment check did not finish.";
      onError(summary.message, error);
      await store.finishSync(provider.id, { error: summary.message });
    }
  }

  // Assisted mode stops here: an administrator confirms each match.
  if (mode !== "automatic") return summary;

  // Records saved by earlier checks count too, so this runs even after a failure.
  for (const payment of pending) {
    try {
      summary.outcomes[payment.id] = await store.verify(payment.id);
    } catch (error) {
      summary.errors += 1;
      onError("A payment could not be checked", error);
    }
  }
  return summary;
}
