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
