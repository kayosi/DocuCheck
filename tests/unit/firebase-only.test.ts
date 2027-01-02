import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe("Firebase is the only backend", () => {
  const files = sources("src");

  it("imports nothing from a Supabase package or the removed Supabase modules", () => {
    const offenders = files.filter((file) =>
      /from\s+["'](@supabase\/|@\/lib\/supabase|@\/lib\/backend)/.test(readFileSync(file, "utf8")),
    );
    expect(offenders).toEqual([]);
  });

  it("reads no Supabase or BACKEND environment variable", () => {
    const offenders = files.filter((file) =>
      /process\.env\.(NEXT_PUBLIC_SUPABASE|SUPABASE_|BACKEND\b|AUTH_COOKIE_SECRET)/.test(
        readFileSync(file, "utf8"),
      ),
    );
    expect(offenders).toEqual([]);
  });
});
