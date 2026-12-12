import type { Tx } from "./types";

/** The next number in a named sequence (order numbers, for example). */
export async function prepareNext(tx: Tx, name: string): Promise<{ value: number; apply(): void }> {
  const at = `counters/${name}`;
  const current = ((await tx.get(at))?.value as number | undefined) ?? 0;
  const value = current + 1;
  return { value, apply: () => tx.set(at, { value }) };
}
