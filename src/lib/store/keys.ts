import { createHash, randomUUID } from "node:crypto";

/** A Firestore-safe document id for any text: fixed length, no slashes. */
export function keyId(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export const newId = (): string => randomUUID();
