import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it, vi } from "vitest";

import { MemoryStore } from "@/lib/store/memory";

// The action side of no-supabase-queries.test.ts. Server actions are called with a form
// full of plausible values; one that gets past its validation must not reach Supabase.
// Validation failures are not a pass for the action's later code, so the static sweep
// (scripts/supabase-sweep.mjs) covers what a form like this cannot reach.

const calls: string[] = [];
const store = new MemoryStore();
const stub = (name: string) => () => {
  calls.push(`${name}: ${new Error().stack?.split("\n").slice(2, 5).join(" | ")}`);
  throw new Error(`Supabase was used (${name})`);
};

vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: stub("server client") }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: stub("admin client") }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined, unstable_cache: (f: unknown) => f }));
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

const ID = "00000000-0000-4000-8000-000000000001";
const FIELDS: Record<string, string> = {
  orderId: ID, paymentId: ID, requestId: ID, id: ID, uploadId: ID, sellerId: ID, buyerId: ID, userId: ID, documentId: ID, claimId: ID,
  rateId: ID, priceId: ID, serviceTypeId: ID, applicationId: ID, payoutId: ID, entryId: ID, planId: ID, serviceId: ID, chatId: ID, conversationId: ID,
  note: "A note for the record", reason: "A reason for the record", message: "Hello there", body: "Hello there", amount: "100", name: "Test name", result: "clean",
  minutes: "30", open: "true", transactionId: "TX-SWEEP-0001", reference: "REF-SWEEP-0001", method: "Bank", decision: "approve", status: "active",
};

const root = join(process.cwd(), "src/features");
const files: { name: string; file: string }[] = [];
for (const dir of readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory())) {
  for (const file of ["actions.ts", "admin-actions.ts"]) if (existsSync(join(root, dir.name, file))) files.push({ name: dir.name, file: file.replace(".ts", "") });
}
let called = 0;

beforeAll(() => {
  process.env.BACKEND = "firebase";
});

describe("actions on Firebase never reach Supabase", () => {
  it("would notice: the same action on the Supabase backend is recorded", async () => {
    process.env.BACKEND = "supabase";
    try {
      const booking = await import("@/features/booking/actions");
      const form = new FormData();
      form.set("open", "true");
      await booking.setBookingAction({ status: "idle" }, form).catch(() => undefined);
      expect(calls.length).toBeGreaterThan(0);
    } finally {
      process.env.BACKEND = "firebase";
      calls.length = 0;
    }
  });
  it("finds the action modules", () => {
    expect(files.length).toBeGreaterThanOrEqual(20);
  });
  for (const { name, file } of files) {
    it(`${name}/${file}`, async () => {
      const mod = (await import(`@/features/${name}/${file}.ts`)) as Record<string, unknown>;
      for (const [exported, fn] of Object.entries(mod)) {
        if (typeof fn !== "function") continue;
        const form = new FormData();
        for (const [k, v] of Object.entries(FIELDS)) form.set(k, v);
        called += 1;
        const run = fn as (...args: unknown[]) => unknown;
        await Promise.resolve()
          .then(() => (run.length >= 2 ? run({ status: "idle" }, form) : run(ID, ID, 1, ID)))
          .catch(() => undefined);
        expect(calls, `${name}.${exported}`).toEqual([]);
      }
    });
  }
  it("called more than a hundred actions", () => {
    expect(called).toBeGreaterThan(100);
  });
});
