import { describe, expect, it, vi } from "vitest";

import { requestPasswordReset, signIn, signUp, type AccountDeps } from "@/features/auth-firebase/accounts";
import { backend } from "@/lib/backend";
import { AppError } from "@/lib/errors";
import {
  classifyIdentityError,
  createIdentityClient,
  IdentityError,
  type IdentityFailure,
} from "@/lib/firebase/identity";
import { MemoryStore } from "@/lib/store/memory";

function makeDeps(overrides: Partial<AccountDeps["identity"]> = {}, verified = true) {
  const store = new MemoryStore();
  const roles: Record<string, string> = {};
  const deleted: string[] = [];
  const identity = {
    signUp: vi.fn(async () => ({ uid: "u1", email: "a@b.co", idToken: "tok" })),
    signIn: vi.fn(async () => ({ uid: "u1", email: "a@b.co", idToken: "tok" })),
    sendVerificationEmail: vi.fn(async () => undefined),
    sendPasswordReset: vi.fn(async () => undefined),
    ...overrides,
  };
  const deps: AccountDeps = {
    identity,
    admin: {
      setRole: async (uid, role) => void (roles[uid] = role),
      isEmailVerified: async () => verified,
      deleteUser: async (uid) => void deleted.push(uid),
    },
    store,
    now: () => new Date("2026-12-26T10:00:00Z"),
  };
  return { deps, store, roles, deleted, identity };
}

const failure = (f: IdentityFailure) => new IdentityError(f, f);

describe("sign up", () => {
  it("creates a buyer profile, sets the buyer role and sends the confirmation email", async () => {
    const { deps, store, roles, identity } = makeDeps();
    await signUp(deps, { fullName: "Ann Wanjiru", email: "a@b.co", password: "x" });
    expect(await store.get("users/u1")).toMatchObject({ role: "buyer", status: "active", fullName: "Ann Wanjiru" });
    expect(roles.u1).toBe("buyer");
    expect(identity.sendVerificationEmail).toHaveBeenCalledWith("tok");
    const audit = await store.query({ collection: "auditLogs" });
    expect(audit.map((a) => a.data.action)).toEqual(["auth.sign_up"]);
  });

  it("gives an existing address the same answer and writes nothing", async () => {
    const { deps, store } = makeDeps({
      signUp: async () => {
        throw failure("EMAIL_EXISTS");
      },
    });
    await expect(signUp(deps, { fullName: "Ann", email: "a@b.co", password: "x" })).resolves.toBeUndefined();
    expect(await store.get("users/u1")).toBeNull();
  });

  it("removes the new sign-in if the profile cannot be saved", async () => {
    const { deps, store, deleted } = makeDeps();
    await store.transaction(async (tx) => tx.create("users/u1", { role: "buyer" })); // forces a conflict
    await expect(signUp(deps, { fullName: "Ann", email: "a@b.co", password: "x" })).rejects.toMatchObject({
      code: "INTERNAL",
    });
    expect(deleted).toEqual(["u1"]);
  });

  it("maps a weak password to a validation error", async () => {
    const { deps } = makeDeps({
      signUp: async () => {
        throw failure("WEAK_PASSWORD");
      },
    });
    await expect(signUp(deps, { fullName: "Ann", email: "a@b.co", password: "x" })).rejects.toMatchObject({
      code: "VALIDATION",
    });
  });
});

describe("sign in", () => {
  const input = { email: "a@b.co", password: "x" };

  it("signs in an active, confirmed account", async () => {
    const { deps, store } = makeDeps();
    await store.transaction(async (tx) => tx.create("users/u1", { role: "seller", status: "active" }));
    expect(await signIn(deps, input)).toMatchObject({ kind: "signed_in", role: "seller", uid: "u1" });
  });

  it("uses the stored role, not anything the browser sent", async () => {
    const { deps, store } = makeDeps();
    await store.transaction(async (tx) => tx.create("users/u1", { role: "buyer", status: "active" }));
    expect(await signIn(deps, input)).toMatchObject({ role: "buyer" });
  });

  it("turns away a Firebase user that has no profile", async () => {
    const { deps } = makeDeps();
    await expect(signIn(deps, input)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });

  it("asks for email confirmation and resends the link", async () => {
    const { deps, store, identity } = makeDeps({}, false);
    await store.transaction(async (tx) => tx.create("users/u1", { role: "buyer", status: "active" }));
    expect(await signIn(deps, input)).toEqual({ kind: "unverified" });
    expect(identity.sendVerificationEmail).toHaveBeenCalled();
  });

  it("reports a suspended account so the site can say so", async () => {
    const { deps, store } = makeDeps();
    await store.transaction(async (tx) => tx.create("users/u1", { role: "buyer", status: "suspended" }));
    expect(await signIn(deps, input)).toMatchObject({ kind: "suspended" });
  });

  it("gives one message for a wrong password and an unknown email", async () => {
    for (const f of ["INVALID_CREDENTIALS"] as const) {
      const { deps } = makeDeps({
        signIn: async () => {
          throw failure(f);
        },
      });
      const error = await signIn(deps, input).catch((e) => e);
      expect(error).toBeInstanceOf(AppError);
      expect(error.code).toBe("UNAUTHENTICATED");
      expect(error.publicMessage).toBe("That email and password do not match an account.");
    }
  });

  it("maps rate limiting and an unreachable service", async () => {
    const limited = makeDeps({ signIn: async () => { throw failure("TOO_MANY_ATTEMPTS"); } });
    await expect(signIn(limited.deps, input)).rejects.toMatchObject({ code: "RATE_LIMITED" });
    const down = makeDeps({ signIn: async () => { throw new Error("network"); } });
    await expect(signIn(down.deps, input)).rejects.toMatchObject({ code: "UNAVAILABLE" });
  });
});

describe("password reset", () => {
  it("is silent about unknown addresses", async () => {
    const { deps } = makeDeps({
      sendPasswordReset: async () => {
        throw failure("INVALID_EMAIL");
      },
    });
    await expect(requestPasswordReset(deps, "nobody@b.co")).resolves.toBeUndefined();
  });
  it("still reports rate limiting", async () => {
    const { deps } = makeDeps({
      sendPasswordReset: async () => {
        throw failure("TOO_MANY_ATTEMPTS");
      },
    });
    await expect(requestPasswordReset(deps, "a@b.co")).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });
});

describe("identity client", () => {
  const reply = (status: number, body: unknown) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it("posts to the live API with the key and parses the sign-in", async () => {
    const fetchMock = reply(200, { localId: "u9", email: "a@b.co", idToken: "t" });
    const client = createIdentityClient({ apiKey: "KEY", fetch: fetchMock as never });
    expect(await client.signIn("a@b.co", "pw")).toEqual({ uid: "u9", email: "a@b.co", idToken: "t" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=KEY");
    expect(JSON.parse(init.body as string)).toEqual({ email: "a@b.co", password: "pw", returnSecureToken: true });
  });

  it("targets the emulator when a host is given", async () => {
    const fetchMock = reply(200, { localId: "u", idToken: "t" });
    await createIdentityClient({ apiKey: "k", emulatorHost: "127.0.0.1:9099", fetch: fetchMock as never }).signUp("a@b.co", "pw");
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toMatch(
      /^http:\/\/127\.0\.0\.1:9099\/identitytoolkit\.googleapis\.com\/v1\/accounts:signUp\?key=k$/,
    );
  });

  it("raises a classified error and rejects a malformed success", async () => {
    const bad = createIdentityClient({
      apiKey: "k",
      fetch: reply(400, { error: { message: "EMAIL_EXISTS" } }) as never,
    });
    await expect(bad.signUp("a@b.co", "pw")).rejects.toMatchObject({ failure: "EMAIL_EXISTS" });
    const odd = createIdentityClient({ apiKey: "k", fetch: reply(200, {}) as never });
    await expect(odd.signIn("a@b.co", "pw")).rejects.toMatchObject({ failure: "UNKNOWN" });
  });

  it("classifies Firebase messages including appended detail", () => {
    expect(classifyIdentityError("WEAK_PASSWORD : Password should be at least 6 characters")).toBe("WEAK_PASSWORD");
    expect(classifyIdentityError("INVALID_LOGIN_CREDENTIALS")).toBe("INVALID_CREDENTIALS");
    expect(classifyIdentityError("TOO_MANY_ATTEMPTS_TRY_LATER : blocked")).toBe("TOO_MANY_ATTEMPTS");
    expect(classifyIdentityError("SOMETHING_NEW")).toBe("UNKNOWN");
  });
});

describe("backend switch", () => {
  it("defaults to supabase and accepts firebase", () => {
    expect(backend({})).toBe("supabase");
    expect(backend({ BACKEND: " Firebase " })).toBe("firebase");
  });
  it("refuses a typo instead of guessing", () => {
    expect(() => backend({ BACKEND: "firestore" })).toThrow(/must be/);
  });
});
