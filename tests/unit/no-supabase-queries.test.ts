import { readdirSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it, vi } from "vitest";

import { MemoryStore } from "@/lib/store/memory";

// On BACKEND=firebase no query may reach Supabase. Every Supabase client is replaced
// by one that records the call, then every exported query function is called.

const calls: string[] = [];
const store = new MemoryStore();
const stub = (name: string) => () => {
  calls.push(`${name}: ${new Error().stack?.split("\n").slice(2, 5).join(" | ")}`);
  throw new Error(`Supabase was used (${name})`);
};

vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: stub("server client") }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: stub("admin client") }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => undefined, delete: () => undefined }), headers: async () => new Headers() }));
vi.mock("@/lib/firebase/admin", () => ({
  store: () => store,
  adminAuth: () => new Proxy({}, { get: () => async () => null }),
  documentBucket: () => ({ file: () => ({}) }),
}));
vi.mock("@/features/auth/session", () => {
  const viewer = (role: string) => ({ id: "00000000-0000-4000-8000-0000000000a1", email: "x@example.com", signInPhone: null, role, status: "active", fullName: "Test", phone: null });
  return {
    getViewer: async () => viewer("admin"),
    requireRole: async (...roles: string[]) => viewer(roles[0] ?? "admin"),
    requireActiveViewer: async () => viewer("admin"),
  };
});

let called = 0;
const ID = "00000000-0000-4000-8000-000000000001";
const root = join(process.cwd(), "src/features");
const modules = readdirSync(root, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .filter((name) => readdirSync(join(root, name)).includes("queries.ts"));

beforeAll(() => {
  process.env.BACKEND = "firebase";
});

describe("queries on Firebase never reach Supabase", () => {
  it("would notice: the same call on the Supabase backend is recorded", async () => {
    process.env.BACKEND = "supabase";
    try {
      const orders = await import("@/features/orders/queries");
      await orders.listAllOrders(5).catch(() => undefined);
      expect(calls.length).toBeGreaterThan(0);
    } finally {
      process.env.BACKEND = "firebase";
      calls.length = 0;
    }
  });

  it("finds the query modules", () => {
    expect(modules.length).toBeGreaterThanOrEqual(20);
  });
  for (const name of modules) {
    it(`${name}/queries`, async () => {
      const mod = (await import(`@/features/${name}/queries.ts`)) as Record<string, unknown>;
      for (const [exported, fn] of Object.entries(mod)) {
        if (typeof fn !== "function") continue;
        // Wrong arguments or missing data are fine: only a Supabase call is a failure.
        called += 1;
        await Promise.resolve()
          .then(() => (fn as (...args: unknown[]) => unknown)(ID, ID, 1, ID))
          .catch(() => undefined);
        expect(calls, `${name}.${exported}`).toEqual([]);
      }
    });
  }
});

describe("coverage", () => {
  it("called more than a hundred exported queries", () => {
    expect(called).toBeGreaterThan(100);
  });
});
