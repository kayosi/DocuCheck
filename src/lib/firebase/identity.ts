// A small client for the Firebase Authentication REST API (Identity Toolkit).
//
// The Admin SDK cannot check a password, so sign-up, sign-in and the emails for
// confirming an address or resetting a password go through this API with the
// project's web API key. That key is not a secret (Firebase designs it to be
// public) but it stays on the server here, so the browser never talks to Firebase
// directly and the app needs no Firebase client package. Pass `fetch` in to test.

export type IdentityFailure =
  | "EMAIL_EXISTS"
  | "INVALID_CREDENTIALS"
  | "USER_DISABLED"
  | "TOO_MANY_ATTEMPTS"
  | "WEAK_PASSWORD"
  | "INVALID_EMAIL"
  | "NOT_ALLOWED"
  | "INVALID_LINK"
  | "UNKNOWN";

export class IdentityError extends Error {
  constructor(
    readonly failure: IdentityFailure,
    readonly raw: string,
  ) {
    super(`Firebase Authentication: ${raw}`);
    this.name = "IdentityError";
  }
}

export type IdentityConfig = {
  apiKey: string;
  /** "127.0.0.1:9099" when using the Auth emulator. */
  emulatorHost?: string;
  fetch?: typeof fetch;
};

export type SignedIn = { uid: string; email: string; idToken: string };

export function classifyIdentityError(raw: string): IdentityFailure {
  // Firebase sometimes appends detail: "WEAK_PASSWORD : Password should be ...".
  const code = raw.split(/[\s:]/)[0] ?? "";
  switch (code) {
    case "EMAIL_EXISTS":
      return "EMAIL_EXISTS";
    case "INVALID_LOGIN_CREDENTIALS":
    case "INVALID_PASSWORD":
    case "EMAIL_NOT_FOUND":
      return "INVALID_CREDENTIALS";
    case "USER_DISABLED":
      return "USER_DISABLED";
    case "TOO_MANY_ATTEMPTS_TRY_LATER":
      return "TOO_MANY_ATTEMPTS";
    case "WEAK_PASSWORD":
      return "WEAK_PASSWORD";
    case "INVALID_EMAIL":
      return "INVALID_EMAIL";
    case "EXPIRED_OOB_CODE":
    case "INVALID_OOB_CODE":
      return "INVALID_LINK";
    case "OPERATION_NOT_ALLOWED":
      return "NOT_ALLOWED";
    default:
      return "UNKNOWN";
  }
}

export function createIdentityClient(config: IdentityConfig) {
  const doFetch = config.fetch ?? fetch;
  const base = config.emulatorHost
    ? `http://${config.emulatorHost}/identitytoolkit.googleapis.com/v1`
    : "https://identitytoolkit.googleapis.com/v1";

  async function call(method: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const response = await doFetch(`${base}/${method}?key=${encodeURIComponent(config.apiKey)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const json = (await response.json().catch(() => ({}))) as {
      error?: { message?: string };
    } & Record<string, unknown>;
    if (!response.ok) {
      const raw = json.error?.message ?? `HTTP ${response.status}`;
      throw new IdentityError(classifyIdentityError(raw), raw);
    }
    return json;
  }

  function signedIn(json: Record<string, unknown>): SignedIn {
    const { localId, email, idToken } = json;
    if (typeof localId !== "string" || typeof idToken !== "string") {
      throw new IdentityError("UNKNOWN", "Unexpected response");
    }
    return { uid: localId, email: typeof email === "string" ? email : "", idToken };
  }

  return {
    signUp: async (email: string, password: string) =>
      signedIn(await call("accounts:signUp", { email, password, returnSecureToken: true })),
    signIn: async (email: string, password: string) =>
      signedIn(
        await call("accounts:signInWithPassword", { email, password, returnSecureToken: true }),
      ),
    /** Firebase emails the person a link; the link's page is configured in the console. */
    sendVerificationEmail: async (idToken: string) => {
      await call("accounts:sendOobCode", { requestType: "VERIFY_EMAIL", idToken });
    },
    sendPasswordReset: async (email: string) => {
      await call("accounts:sendOobCode", { requestType: "PASSWORD_RESET", email });
    },
    /** Finishes a password reset link. Returns the address whose password changed. */
    resetPassword: async (oobCode: string, newPassword: string) => {
      const json = await call("accounts:resetPassword", { oobCode, newPassword });
      if (typeof json.email !== "string") throw new IdentityError("UNKNOWN", "Unexpected response");
      return json.email;
    },
    /** Finishes an email confirmation link. */
    confirmEmail: async (oobCode: string) => {
      await call("accounts:update", { oobCode });
    },
    /** Sets a new password for a freshly signed-in person. Returns a new ID token. */
    changePassword: async (idToken: string, password: string) =>
      signedIn(await call("accounts:update", { idToken, password, returnSecureToken: true })),
    /** Exchanges an Admin SDK custom token for a signed-in session. */
    signInWithCustomToken: async (token: string) =>
      signedIn(await call("accounts:signInWithCustomToken", { token, returnSecureToken: true })),
  };
}

export type IdentityClient = ReturnType<typeof createIdentityClient>;
