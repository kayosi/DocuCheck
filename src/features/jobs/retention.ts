export const DEFAULT_RETENTION_DAYS = 90;
const MAX_DAYS = 3650;

/**
 * How many days stored files are kept after an order finishes. Zero turns
 * deletion off. A missing value uses the default; anything unreadable is an
 * error rather than a silent guess, because it decides when files are destroyed.
 */
export function parseRetentionDays(raw: string | undefined): { days: number } | { error: string } {
  const value = raw?.trim();
  if (!value) return { days: DEFAULT_RETENTION_DAYS };
  if (!/^\d{1,4}$/.test(value)) {
    return { error: "DOCUMENT_RETENTION_DAYS must be a whole number of days, or 0 to keep files." };
  }
  const days = Number(value);
  if (days > MAX_DAYS) return { error: `DOCUMENT_RETENTION_DAYS cannot exceed ${MAX_DAYS}.` };
  // Under a week would remove files while the problem window and disputes may still matter.
  if (days > 0 && days < 7) return { error: "DOCUMENT_RETENTION_DAYS must be at least 7, or 0." };
  return { days };
}
