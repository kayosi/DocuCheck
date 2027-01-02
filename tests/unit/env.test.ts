import { describe, expect, it } from "vitest";

import { parseEnv, publicEnvSchema, serverEnvSchema } from "@/lib/env/schema";

const valid = { NEXT_PUBLIC_APP_URL: "http://localhost:3000/" };
const firebase = {
  FIREBASE_PROJECT_ID: "demo-project",
  FIREBASE_STORAGE_BUCKET: "demo-project.firebasestorage.app",
  FIREBASE_WEB_API_KEY: "web-key",
};

describe("environment validation", () => {
  it("accepts complete settings and trims trailing slashes", () => {
    expect(parseEnv(publicEnvSchema, valid).NEXT_PUBLIC_APP_URL).toBe("http://localhost:3000");
  });

  it("names every missing variable", () => {
    expect(() => parseEnv(publicEnvSchema, {})).toThrow(/NEXT_PUBLIC_APP_URL/);
    expect(() => parseEnv(serverEnvSchema, {})).toThrow(
      /FIREBASE_PROJECT_ID[\s\S]*FIREBASE_STORAGE_BUCKET[\s\S]*FIREBASE_WEB_API_KEY/,
    );
  });

  it("accepts the Firebase settings and leaves the AI keys optional", () => {
    const parsed = parseEnv(serverEnvSchema, firebase);
    expect(parsed.FIREBASE_PROJECT_ID).toBe("demo-project");
    expect(parsed.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("refuses a non-http address without echoing it", () => {
    const run = () => parseEnv(publicEnvSchema, { NEXT_PUBLIC_APP_URL: "ftp://secret-host" });
    expect(run).toThrow(/http\(s\)/);
    expect(run).not.toThrow(/secret-host/);
  });
});
