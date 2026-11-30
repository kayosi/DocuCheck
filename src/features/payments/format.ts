import { formatKes, formatUsdt } from "@/lib/money";

/** An amount in a payment's own currency. */
export function formatAmount(currency: string, amount: number | string): string {
  if (currency === "KES") return formatKes(Math.round(Number(amount) * 100));
  if (currency === "USDT") return formatUsdt(amount);
  return `${amount} ${currency}`;
}
