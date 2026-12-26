import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Route } from "next";
import type { z } from "zod";

import type { ActionState } from "@/lib/action-state";
import { runFormAction } from "@/lib/action";
import { createSessionCookie, SESSION_COOKIE, sessionCookieOptions } from "@/lib/firebase/session";
import { safeRedirectPath } from "@/lib/safe-redirect";

import { landingPathFor } from "../auth/roles";
import { passwordResetRequestSchema, signInSchema, signUpSchema } from "../auth/schemas";
import { requestPasswordReset, signIn, signUp } from "./accounts";
import { accountDeps } from "./service";

// Email and password only for now. Phone sign-in needs a browser-side reCAPTCHA
// step and is planned separately (docs/FIREBASE_MIGRATION_PLAN.md).

type Identified = { identifier: { email: string } | { phone: string } };

function emailOf({ identifier }: Identified): string {
  // The schemas are built with allowPhone=false, so a phone number never gets here.
  if (!("email" in identifier)) throw new Error("Phone sign-in is not available");
  return identifier.email;
}

export async function firebaseSignIn(formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "auth.sign_in",
    schema: signInSchema(false),
    formData,
    handler: async (input: z.output<ReturnType<typeof signInSchema>>) => {
      const result = await signIn(accountDeps(), { email: emailOf(input), password: input.password });
      if (result.kind === "unverified") {
        return {
          status: "error",
          message: "Confirm your email address first. We have sent you a new link.",
        };
      }
      const value = await createSessionCookie(result.idToken);
      (await cookies()).set({ ...sessionCookieOptions, value });
      if (result.kind === "suspended") redirect("/account-suspended");
      return redirect(landingPathFor(result.role, safeRedirectPath(input.next)) as Route);
    },
  });
}

export async function firebaseSignUp(formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "auth.sign_up",
    schema: signUpSchema(false),
    formData,
    handler: async (input: z.output<ReturnType<typeof signUpSchema>>) => {
      const email = emailOf(input);
      await signUp(accountDeps(), { fullName: input.fullName, email, password: input.password });
      return { status: "success", message: `Check ${email} for a link to confirm your account.` };
    },
  });
}

export async function firebaseRequestPasswordReset(formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "auth.request_password_reset",
    schema: passwordResetRequestSchema(false),
    formData,
    handler: async (input: z.output<ReturnType<typeof passwordResetRequestSchema>>) => {
      await requestPasswordReset(accountDeps(), emailOf(input));
      return {
        status: "success",
        message: "If an account exists for that address, a reset link is on its way.",
      };
    },
  });
}

export async function firebaseSignOut(): Promise<never> {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
