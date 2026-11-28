/** Limits enforced by the database functions; repeated here for forms. */
export const MIN_RATE_CENTS = 100;
export const MAX_RATE_CENTS = 10_000_000;

export const DELIVERY_OPTIONS = [15, 30, 45, 60, 90, 120, 180, 240, 360, 720, 1440, 2880] as const;

export const rateFieldName = (serviceTypeId: string) => `rate_${serviceTypeId}`;
