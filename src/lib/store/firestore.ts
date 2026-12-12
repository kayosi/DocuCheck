import "server-only";

import { AggregateField, type Firestore, type Query } from "firebase-admin/firestore";

import { AppError } from "@/lib/errors";

import type { Doc, Found, QuerySpec, Store, Tx } from "./types";

function build(db: Firestore, spec: QuerySpec): Query {
  let query: Query = db.collection(spec.collection);
  for (const [field, value] of spec.where ?? []) query = query.where(field, "==", value);
  if (spec.orderBy) query = query.orderBy(spec.orderBy[0], spec.orderBy[1]);
  if (spec.limit !== undefined) query = query.limit(spec.limit);
  return query;
}

// gRPC status codes Firestore reports.
const NOT_FOUND = 5;
const ALREADY_EXISTS = 6;
const ABORTED = 10;

function translate(error: unknown): never {
  const code = (error as { code?: number } | null)?.code;
  if (code === ALREADY_EXISTS) throw new AppError("CONFLICT", "That record already exists.", { cause: error });
  if (code === NOT_FOUND) throw new AppError("NOT_FOUND", undefined, { cause: error });
  if (code === ABORTED) throw new AppError("CONFLICT", undefined, { cause: error });
  throw error;
}

/** The store backed by Cloud Firestore, through the Admin SDK. Server only. */
export function firestoreStore(db: Firestore): Store {
  const found = (docs: { ref: { path: string }; data(): Doc }[]): Found[] =>
    docs.map((d) => ({ path: d.ref.path, data: d.data() }));
  return {
    async transaction(fn) {
      try {
        return await db.runTransaction(async (raw) => {
          const tx: Tx = {
            get: async (path) => {
              const snap = await raw.get(db.doc(path));
              return snap.exists ? (snap.data() as Doc) : null;
            },
            query: async (spec) => found((await raw.get(build(db, spec))).docs),
            create: (path, data) => void raw.create(db.doc(path), data),
            set: (path, data) => void raw.set(db.doc(path), data),
            update: (path, patch) => void raw.update(db.doc(path), patch),
            delete: (path) => void raw.delete(db.doc(path)),
          };
          return fn(tx);
        });
      } catch (error) {
        return translate(error);
      }
    },
    async get(path) {
      const snap = await db.doc(path).get();
      return snap.exists ? (snap.data() as Doc) : null;
    },
    async query(spec) {
      return found((await build(db, spec).get()).docs);
    },
    async sum(spec, field) {
      const snap = await build(db, spec).aggregate({ total: AggregateField.sum(field) }).get();
      return snap.data().total ?? 0;
    },
  };
}
