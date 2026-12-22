import { describe, expect, it } from "vitest";

// Browsers must have no direct access to the database, whoever they are. This calls the
// emulator's REST endpoint exactly as a browser SDK would (without the emulator's
// "owner" bypass), so the rules in firestore.rules are what decides.
const host = process.env.FIRESTORE_EMULATOR_HOST;
if (!host) throw new Error("Run this with: npm run test:emulator (it starts the Firestore emulator).");

const base = `http://${host}/v1/projects/demo-academic-tools-hub/databases/(default)/documents`;
const unsigned = (claims: Record<string, unknown>) => {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part({ iss: "https://securetoken.google.com/demo-academic-tools-hub", aud: "demo-academic-tools-hub", sub: "u1", user_id: "u1", ...claims })}.`;
};

async function call(method: string, path: string, token?: string, body?: unknown) {
  const response = await fetch(`${base}/${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return response.status;
}
const doc = { fields: { role: { stringValue: "admin" } } };

describe("firestore rules", () => {
  it("deny every read and write from a signed-out browser", async () => {
    expect(await call("GET", "users/anyone")).toBe(403);
    expect(await call("PATCH", "users/anyone", undefined, doc)).toBe(403);
  });

  it("deny a signed-in user, even for their own data and even to make themselves admin", async () => {
    const token = unsigned({ role: "buyer" });
    expect(await call("GET", "users/u1", token)).toBe(403);
    expect(await call("PATCH", "users/u1", token, doc)).toBe(403);
    expect(await call("PATCH", "creditBalances/u1", token, { fields: { balanceKesCents: { integerValue: "1000000" } } })).toBe(403);
  });

  it("deny an administrator's browser too: admin work goes through the server", async () => {
    const token = unsigned({ role: "admin" });
    expect(await call("GET", "journal/x", token)).toBe(403);
    expect(await call("PATCH", "auditLogs/x", token, doc)).toBe(403);
  });
});
