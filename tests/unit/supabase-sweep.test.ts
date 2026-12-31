import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

// A source check that complements no-supabase-queries/actions: in every function that
// creates a Supabase client, a backend() check must come first, unless the function is
// Supabase-only by design and listed here. A new unguarded call fails this test.

const SUPABASE_ONLY = new Set([
  // Upload helpers the dispatching actions call only on the Supabase backend.
  "src/features/chat/uploads.ts",
  "src/features/documents/upload.ts",
  "src/features/homework/uploads.ts",
  "src/features/payments/evidence.ts",
  "src/features/reports/uploads.ts",
  // The Supabase clients themselves, storage, and session refresh.
  "src/lib/supabase/admin.ts",
  "src/lib/supabase/server.ts",
  "src/lib/supabase/proxy.ts",
  "src/lib/storage.ts",
]);
const ALLOWED_FUNCTIONS = new Set([
  // Phone sign-in is switched off on Firebase (phoneAuthEnabled() is false), and these run only after it.
  "src/features/auth/actions.ts:enterAccount",
  "src/features/auth/actions.ts:verifyPhoneCodeAction",
  // Called only from the Supabase branch of the password actions.
  "src/features/auth/actions.ts:endOtherSessions",
  // Chosen once by runAllJobs after its own backend() check.
  "src/features/jobs/run.server.ts:definitions",
]);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry) ? [path] : [];
  });
}

function unguarded(): string[] {
  const found: string[] = [];
  for (const path of sources(join(process.cwd(), "src"))) {
    const file = relative(process.cwd(), path).replaceAll("\\", "/");
    if (SUPABASE_ONLY.has(file)) continue;
    const text = readFileSync(path, "utf8");
    if (!/createSupabase(Server|Admin)Client\(/.test(text)) continue;
    const chunks = text.split(/\n(?=(?:export )?(?:default )?(?:async )?function |export const \w+ = (?:async )?\()/);
    for (const chunk of chunks) {
      const call = chunk.search(/createSupabase(Server|Admin)Client\(/);
      if (call < 0) continue;
      const head = chunk.split("\n")[0]!;
      const name = /function (\w+)/.exec(head)?.[1] ?? /const (\w+)/.exec(head)?.[1] ?? head.slice(0, 60);
      if (name.endsWith("Supabase") || ALLOWED_FUNCTIONS.has(`${file}:${name}`)) continue;
      if (!/backend\(\)/.test(chunk.slice(0, call))) found.push(`${file}: ${name}`);
    }
  }
  return found;
}

describe("Supabase calls are guarded by the backend switch", () => {
  it("has no function that reaches Supabase without checking backend() first", () => {
    expect(unguarded()).toEqual([]);
  });
});
