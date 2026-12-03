/** The marketplace operates on Kenyan time. */
export const TIME_ZONE = "Africa/Nairobi";

const dateTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function formatDateTime(value: string | Date): string {
  return dateTimeFormatter.format(new Date(value));
}

const LOCAL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/;

/**
 * Reads the value of a date-and-time input as Kenyan time (UTC+3, which has no
 * daylight saving). Returns an ISO timestamp, or null if it is not a real date.
 */
export function parseNairobiDateTime(value: string): string | null {
  const match = LOCAL_DATE_TIME.exec(value.trim());
  if (!match) return null;
  const [, year, month, day] = match;
  const calendar = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  // Rejects dates such as 31 February, which would roll into the next month.
  if (calendar.getUTCDate() !== Number(day)) return null;
  const instant = new Date(`${match[0]}+03:00`);
  return Number.isNaN(instant.getTime()) ? null : instant.toISOString();
}

export function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/** Whether a moment is still ahead. Kept here so pages stay free of clock reads. */
export function isFuture(value: string, now = Date.now()): boolean {
  return new Date(value).getTime() > now;
}
