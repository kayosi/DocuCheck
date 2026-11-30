// A preview of the comparison the database makes (private.payment_differences),
// so an administrator can see why a record does or does not match. The database
// decides.

type Requested = {
  currency: string;
  expected_amount: number | string;
  expected_receiver: string;
  orderedAt: string;
};

type Received = {
  currency: string;
  amount: number | string;
  receiver: string;
  paid_at: string;
};

const CLOCK_MARGIN_MS = 5 * 60 * 1000;

export type Field = "currency" | "amount" | "receiving account" | "payment time";

export function recordDifferences(
  requested: Requested,
  record: Received,
  now = Date.now(),
): Field[] {
  const paid = new Date(record.paid_at).getTime();
  const differences: Field[] = [];
  if (record.currency !== requested.currency) differences.push("currency");
  if (Number(record.amount) !== Number(requested.expected_amount)) differences.push("amount");
  if (
    record.receiver.trim().toLowerCase() !==
    requested.expected_receiver.trim().toLowerCase()
  ) {
    differences.push("receiving account");
  }
  if (
    paid < new Date(requested.orderedAt).getTime() - CLOCK_MARGIN_MS ||
    paid > now + CLOCK_MARGIN_MS
  ) {
    differences.push("payment time");
  }
  return differences;
}
