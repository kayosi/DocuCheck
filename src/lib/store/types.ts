// The storage contract the application's business rules are written against.
//
// Firestore has no unique indexes, foreign keys, triggers or SQL functions, so
// every rule the PostgreSQL version enforced inside the database is enforced by
// code that runs inside a transaction on this interface. Two implementations
// exist and one shared contract test runs against both:
//   - memory.ts     used by unit tests that need no Firestore
//   - firestore.ts  the real thing (Firebase Admin SDK, server only)
//
// Conventions that keep the two identical:
//   - A path is "collection/docId" (or deeper: "a/b/c/d"). Ids never contain "/".
//   - Values are JSON: strings, numbers, booleans, null, arrays, plain objects.
//     Times are ISO-8601 strings. Money is integer KES cents. Foreign amounts
//     are decimal strings.
//   - In a transaction every read comes before the first write, as Firestore
//     requires. The memory store enforces the same rule so tests catch it.

export type Doc = Record<string, unknown>;
export type Filter = readonly [field: string, value: string | number | boolean | null];
export type QuerySpec = {
  collection: string;
  where?: readonly Filter[];
  orderBy?: readonly [field: string, direction: "asc" | "desc"];
  limit?: number;
};
export type Found = { path: string; data: Doc };

export interface Tx {
  get(path: string): Promise<Doc | null>;
  query(spec: QuerySpec): Promise<Found[]>;
  /** Fails the transaction with CONFLICT if the document already exists. */
  create(path: string, data: Doc): void;
  /** Replaces the whole document. */
  set(path: string, data: Doc): void;
  /** Merges top-level fields. Fails with NOT_FOUND if the document is missing. */
  update(path: string, patch: Doc): void;
  delete(path: string): void;
}

export interface Store {
  /** Runs fn, retrying it if another transaction changed what it read. */
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  get(path: string): Promise<Doc | null>;
  query(spec: QuerySpec): Promise<Found[]>;
  sum(spec: Pick<QuerySpec, "collection" | "where">, field: string): Promise<number>;
}
