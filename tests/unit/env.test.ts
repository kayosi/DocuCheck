import { describe, expect, it } from "vitest";

import { parseEnv, publicEnvSchema, serverEnvSchema } from "@/lib/env/schema";

const valid = {
  NEXT_PUBLIC_APP_URL: "http://localhost:3000/",
  NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
};

describe("environment validation", () => {
  it("accepts complete settings and trims trailing slashes", () => {
    expect(parseEnv(publicEnvSchema, valid).NEXT_PUBLIC_APP_URL).toBe("http://localhost:3000");
  });

  it("names every missing variable", () => {
    expect(() => parseEnv(publicEnvSchema, {})).toThrow(
      /NEXT_PUBLIC_APP_URL[\s\S]*NEXT_PUBLIC_SUPABASE_URL[\s\S]*PUBLISHABLE_KEY/,
    );
  });

  it("refuses a secret key in the public slot without echoing it", () => {
    const run = () =>
      parseEnv(publicEnvSchema, {
        ...valid,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_secret_abc123",
      });
    expect(run).toThrow(/not the secret key/);
    expect(run).not.toThrow(/abc123/);
  });

  it("requires a long cookie secret", () => {
    expect(() =>
      parseEnv(serverEnvSchema, {
        SUPABASE_SECRET_KEY: "sb_secret_test",
        AUTH_COOKIE_SECRET: "short",
      }),
    ).toThrow(/at least 32/);
  });
});
