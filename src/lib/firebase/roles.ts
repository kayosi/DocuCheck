export const ROLES = ["buyer", "seller", "admin"] as const;
export type Role = (typeof ROLES)[number];

/** The role carried in a verified token's claims, or null if it has none we recognise. */
export function roleFromClaims(claims: Record<string, unknown> | undefined | null): Role | null {
  const role = claims?.role;
  return typeof role === "string" && (ROLES as readonly string[]).includes(role) ? (role as Role) : null;
}
