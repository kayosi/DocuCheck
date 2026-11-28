/**
 * Money is handled as integers to avoid floating point error:
 * KES in cents, exchange rates with four decimal places.
 */

const kesFormatter = new Intl.NumberFormat("en-KE", {
  style: "currency",
  currency: "KES",
  minimumFractionDigits: 2,
});

export function formatKes(cents: number): string {
  if (!Number.isSafeInteger(cents)) throw new RangeError("KES cents must be a safe integer");
  return kesFormatter.format(cents / 100);
}

export function formatUsdt(amount: number | string): string {
  const value = Number(amount);
  if (!Number.isFinite(value)) throw new RangeError("USDT amount must be a number");
  return `${value.toLocaleString("en-KE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  })} USDT`;
}

/**
 * KES cents to USDT, rounded up to 2 decimal places, as a decimal string.
 * Must match private.kes_cents_to_usdt in the database.
 *
 * @param kesPerUsdt decimal string with at most 4 decimal places, e.g. "129.5000"
 */
export function kesCentsToUsdt(kesCents: number, kesPerUsdt: string): string {
  if (!Number.isSafeInteger(kesCents) || kesCents < 0) {
    throw new RangeError("KES cents must be a non-negative safe integer");
  }
  const match = /^(\d{1,8})(?:\.(\d{1,4}))?$/.exec(kesPerUsdt);
  if (!match) throw new RangeError("Exchange rate must have at most 4 decimal places");
  const scaledRate = BigInt(match[1]!) * 10_000n + BigInt((match[2] ?? "").padEnd(4, "0"));
  if (scaledRate === 0n) throw new RangeError("Exchange rate must be positive");

  const numerator = BigInt(kesCents) * 10_000n;
  const usdtCents = numerator / scaledRate + (numerator % scaledRate > 0n ? 1n : 0n);
  return `${usdtCents / 100n}.${(usdtCents % 100n).toString().padStart(2, "0")}`;
}

/**
 * Reads a typed KES amount such as "150", "1,250" or "99.50" into cents,
 * without floating point arithmetic. Returns null if it is not an amount.
 */
export function parseKesToCents(input: string): number | null {
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(input.replace(/[\s,]/g, ""));
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}
