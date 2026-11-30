// How payments are checked, from server environment variables. Pure, so it can
// be tested; read it through verification.server.ts.

export const VERIFICATION_MODES = ["manual", "assisted", "automatic"] as const;
export type VerificationMode = (typeof VERIFICATION_MODES)[number];

export type PaymentConfig = {
  mode: VerificationMode;
  credentials: { apiKey: string; apiSecret: string; baseUrl?: string } | null;
  /** Why the requested mode is not in effect. Names variables, never values. */
  problem: string | null;
};

// Where a signed request may be sent: Binance, or a stand-in on this machine.
const ALLOWED_BASE = /^(https:\/\/api(-gcp|[1-4])?\.binance\.com|http:\/\/(127\.0\.0\.1|localhost):\d{2,5})$/;

const manual = (problem: string | null = null): PaymentConfig => ({
  mode: "manual",
  credentials: null,
  problem,
});

export function readPaymentConfig(source: Record<string, string | undefined>): PaymentConfig {
  const requested = (source.BINANCE_PAY_VERIFICATION ?? "").trim().toLowerCase() || "manual";
  if (!(VERIFICATION_MODES as readonly string[]).includes(requested)) {
    return manual("BINANCE_PAY_VERIFICATION must be manual, assisted or automatic.");
  }
  if (requested === "manual") return manual();

  const apiKey = source.BINANCE_API_KEY?.trim();
  const apiSecret = source.BINANCE_API_SECRET?.trim();
  if (!apiKey || !apiSecret) {
    return manual("BINANCE_API_KEY and BINANCE_API_SECRET are both required.");
  }
  const baseUrl = source.BINANCE_API_BASE_URL?.trim().replace(/\/+$/, "") || undefined;
  if (baseUrl && !ALLOWED_BASE.test(baseUrl)) {
    return manual("BINANCE_API_BASE_URL is not a Binance address.");
  }
  return {
    mode: requested as VerificationMode,
    credentials: { apiKey, apiSecret, baseUrl },
    problem: null,
  };
}
