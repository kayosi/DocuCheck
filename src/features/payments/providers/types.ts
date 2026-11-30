// The boundary between payment providers and the rest of the application.
// A provider only reports money it can show was received. It decides nothing
// about orders: matching happens in the database.

/** Money received, as the provider's own records describe it. */
export type IncomingTransaction = {
  transactionId: string;
  currency: string;
  /** A decimal string, so no precision is lost. */
  amount: string;
  /** The provider's identifier of the account that received it. */
  receiver: string;
  paidAt: Date;
  payerName: string | null;
};

export type ProviderFailureReason =
  | "rate_limited"
  | "unauthorized"
  | "unavailable"
  | "invalid_response";

export type IncomingResult =
  | {
      ok: true;
      transactions: IncomingTransaction[];
      /** False when there was more history than could be read this time. */
      complete: boolean;
      /** Incoming entries that lacked a detail needed to verify them. */
      skipped: number;
    }
  | {
      ok: false;
      reason: ProviderFailureReason;
      /** Safe to store and show to the administrator. Never contains a key. */
      message: string;
      retryAfterSeconds?: number;
    };

export interface PaymentProvider {
  readonly id: "binance_pay";
  listIncoming(window: { from: Date; to: Date }): Promise<IncomingResult>;
}
