import { AppError } from "@/lib/errors";

import { keyId } from "./keys";
import type { Tx } from "./types";

// Firestore has no unique indexes. A value that must be used once (a payment
// transaction ID, an idempotency key) is claimed by creating a document whose id
// is derived from the value. Creating a document that exists fails, so two
// transactions racing for the same value cannot both win.

const path = (namespace: string, value: string) => `unique/${keyId(`${namespace}:${value}`)}`;

export type Claim = { apply(): void };

/**
 * Reads whether the value is free. Throws CONFLICT with `message` when it is
 * taken. The returned claim writes the marker; call it after all reads.
 * `caseInsensitive` makes "ABC" and "abc" the same value.
 */
export async function prepareUnique(
  tx: Tx,
  namespace: string,
  value: string,
  owner: Record<string, unknown>,
  message: string,
  options: { caseInsensitive?: boolean } = {},
): Promise<Claim> {
  const normal = options.caseInsensitive ? value.toLowerCase() : value;
  const at = path(namespace, normal);
  if (await tx.get(at)) throw new AppError("CONFLICT", message);
  return { apply: () => tx.create(at, { namespace, owner }) };
}

/** Frees a value so it can be claimed again (for example after a rejection). */
export function releaseUnique(
  tx: Tx,
  namespace: string,
  value: string,
  options: { caseInsensitive?: boolean } = {},
): void {
  tx.delete(path(namespace, options.caseInsensitive ? value.toLowerCase() : value));
}

/** True when the value is claimed. Reads only, for callers that answer instead of failing. */
export async function isClaimed(
  tx: Pick<Tx, "get">,
  namespace: string,
  value: string,
  options: { caseInsensitive?: boolean } = {},
): Promise<boolean> {
  return (await tx.get(path(namespace, options.caseInsensitive ? value.toLowerCase() : value))) !== null;
}

/** Claims a value without having read it first. Fails the transaction if it is taken. */
export function claimUnique(
  tx: Pick<Tx, "create">,
  namespace: string,
  value: string,
  owner: Record<string, unknown>,
  options: { caseInsensitive?: boolean } = {},
): void {
  tx.create(path(namespace, options.caseInsensitive ? value.toLowerCase() : value), { namespace, owner });
}
