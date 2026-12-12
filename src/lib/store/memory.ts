import { AppError } from "@/lib/errors";

import type { Doc, Found, QuerySpec, Store, Tx } from "./types";

type Write =
  | { kind: "create" | "set"; path: string; data: Doc }
  | { kind: "update"; path: string; data: Doc }
  | { kind: "delete"; path: string };

const clone = <T,>(value: T): T => structuredClone(value);
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const MAX_ATTEMPTS = 5;

/**
 * An in-memory store with the transaction behaviour the application relies on:
 * optimistic concurrency with retry, create-fails-if-exists, update-fails-if-
 * missing, and reads-before-writes. Each read yields to other work so that
 * concurrent transactions really interleave in tests.
 */
export class MemoryStore implements Store {
  private docs = new Map<string, { data: Doc; version: number }>();
  private counter = 0;

  private matches(path: string, spec: QuerySpec): boolean {
    const cut = path.lastIndexOf("/");
    if (path.slice(0, cut) !== spec.collection) return false;
    const data = this.docs.get(path)!.data;
    return (spec.where ?? []).every(([field, value]) => data[field] === value);
  }

  private run(spec: QuerySpec): Found[] {
    let found = [...this.docs.keys()]
      .filter((path) => this.matches(path, spec))
      .map((path) => ({ path, data: clone(this.docs.get(path)!.data) }));
    if (spec.orderBy) {
      const [field, direction] = spec.orderBy;
      const sign = direction === "asc" ? 1 : -1;
      found.sort((a, b) => {
        const x = a.data[field] as string | number;
        const y = b.data[field] as string | number;
        return x < y ? -sign : x > y ? sign : 0;
      });
    }
    if (spec.limit !== undefined) found = found.slice(0, spec.limit);
    return found;
  }

  private signature(found: Found[]) {
    return found.map((f) => `${f.path}@${this.docs.get(f.path)?.version ?? 0}`).join("|");
  }

  async get(path: string) {
    await turn();
    const doc = this.docs.get(path);
    return doc ? clone(doc.data) : null;
  }

  async query(spec: QuerySpec) {
    await turn();
    return this.run(spec);
  }

  async sum(spec: Pick<QuerySpec, "collection" | "where">, field: string) {
    await turn();
    return this.run(spec).reduce((total, f) => total + (Number(f.data[field]) || 0), 0);
  }

  async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      const reads = new Map<string, number>();
      const queries: { spec: QuerySpec; signature: string }[] = [];
      const writes: Write[] = [];
      const guard = () => {
        if (writes.length > 0) throw new Error("A transaction must read before it writes");
      };
      const tx: Tx = {
        get: async (path) => {
          guard();
          await turn();
          const doc = this.docs.get(path);
          reads.set(path, doc?.version ?? 0);
          return doc ? clone(doc.data) : null;
        },
        query: async (spec) => {
          guard();
          await turn();
          const found = this.run(spec);
          queries.push({ spec, signature: this.signature(found) });
          return found;
        },
        create: (path, data) => void writes.push({ kind: "create", path, data: clone(data) }),
        set: (path, data) => void writes.push({ kind: "set", path, data: clone(data) }),
        update: (path, data) => void writes.push({ kind: "update", path, data: clone(data) }),
        delete: (path) => void writes.push({ kind: "delete", path }),
      };

      const result = await fn(tx);

      // Commit: no awaits from here, so nothing can interleave.
      const stale =
        [...reads].some(([path, version]) => (this.docs.get(path)?.version ?? 0) !== version) ||
        queries.some((q) => this.signature(this.run(q.spec)) !== q.signature);
      if (stale) {
        if (attempt >= MAX_ATTEMPTS) throw new AppError("CONFLICT");
        continue;
      }
      const staged = new Map<string, Doc | null>();
      const current = (path: string) =>
        staged.has(path) ? staged.get(path)! : (this.docs.get(path)?.data ?? null);
      for (const write of writes) {
        if (write.kind === "create") {
          if (current(write.path)) throw new AppError("CONFLICT", "That record already exists.");
          staged.set(write.path, write.data);
        } else if (write.kind === "set") {
          staged.set(write.path, write.data);
        } else if (write.kind === "update") {
          const existing = current(write.path);
          if (!existing) throw new AppError("NOT_FOUND");
          staged.set(write.path, { ...existing, ...write.data });
        } else {
          staged.set(write.path, null);
        }
      }
      for (const [path, data] of staged) {
        if (data === null) this.docs.delete(path);
        else this.docs.set(path, { data, version: ++this.counter });
      }
      return result;
    }
  }
}
