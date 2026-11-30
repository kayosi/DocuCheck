type Request = {
  id: string;
  settles_kes_cents: number;
  superseded_at: string | null;
  created_at: string;
};

/**
 * Splits an order's payment instructions into the ones to follow now and earlier
 * ones for the same amount, which someone may already have paid.
 */
export function splitInstructions<T extends Request>(requests: T[], outstandingCents: number) {
  const payable = requests.filter((r) => r.settles_kes_cents === outstandingCents);
  return {
    current: payable.filter((r) => r.superseded_at === null),
    earlier: payable.filter((r) => r.superseded_at !== null),
  };
}
