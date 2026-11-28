// Limits enforced by the database functions; repeated here for forms.

export const TURNAROUND_OPTIONS = [
  30, 60, 120, 180, 360, 720, 1440, 2880, 4320, 10080,
] as const;

export const MIN_PRICE_CENTS = 100;
export const MAX_PRICE_CENTS = 10_000_000;

export function formatTurnaround(minutes: number): string {
  if (minutes >= 2880 && minutes % 1440 === 0) return `${minutes / 1440} days`;
  if (minutes < 60) return `${minutes} minutes`;
  if (minutes % 60 === 0) return minutes === 60 ? "1 hour" : `${minutes / 60} hours`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** The database stores four decimal places; this is its exact decimal form. */
export const rateString = (kesPerUsdt: number) => kesPerUsdt.toFixed(4);

/** "129.5000" reads as "129.50". */
export const formatRate = (kesPerUsdt: number) =>
  rateString(kesPerUsdt).replace(/(\.\d\d\d*?)0+$/, "$1");
