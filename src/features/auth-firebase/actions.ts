import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Route } from "next";
import type { z } from "zod";

import type { ActionState } from "@/lib/action-state";
import { runFormAction } from "@/lib/action";
import { createSessionCookie, SESSION_COOKIE, sessionCookieOptions } from "@/lib/firebase/session";
import { safeRedirectPath } from "@/lib/safe-redirect";

import { requireActiveViewer } from "../auth/session";
import { landingPathFor } from "../auth/roles";
import { passwordChangeSchema, passwordResetRequestSchema, passwordUpdateSchema, signInSchema, signUpSchema } from "../auth/schemas";
import { changePassword, endOtherSessions, requestPasswordReset, resetPassword, signIn, signUp } from "./accounts";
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

const OOB_CODE = /^[A-Za-z0-9_-]{10,512}$/;

/** Finishes a reset link: the code comes from the email link, never from a signed-in session. */
export async function firebaseUpdatePassword(formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "auth.update_password",
    schema: passwordUpdateSchema,
    formData,
    handler: async ({ password }) => {
      const code = String(formData.get("oobCode") ?? "");
      if (!OOB_CODE.test(code)) {
        return { status: "error", message: "This link has expired or was already used. Request a new one." };
      }
      await resetPassword(accountDeps(), { oobCode: code, password });
      redirect("/login?reset=1");
    },
  });
}

async function replaceSession(idToken: string) {
  const value = await createSessionCookie(idToken);
  (await cookies()).set({ ...sessionCookieOptions, value });
}

export async function firebaseChangePassword(formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "auth.change_password",
    schema: passwordChangeSchema,
    formData,
    handler: async ({ currentPassword, password }) => {
      const viewer = await requireActiveViewer();
      if (!viewer.email) throw new Error("This account has no email address");
      const result = await changePassword(accountDeps(), { uid: viewer.id, email: viewer.email, currentPassword, password });
      if (!result.ok) {
        return {
          status: "error",
          message: "Check the highlighted fields and try again.",
          fieldErrors: { currentPassword: ["That is not your current password"] },
        };
      }
      await replaceSession(result.idToken);
      return { status: "success", message: "Password changed. Your other devices have been signed out." };
    },
  });
}

export async function firebaseSignOutOtherDevices(): Promise<ActionState> {
  const viewer = await requireActiveViewer();
  await replaceSession(await endOtherSessions(accountDeps(), viewer.id));
  return { status: "success", message: "Your other devices have been signed out." };
}
