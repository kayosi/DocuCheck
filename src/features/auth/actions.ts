"use server";

import { redirect } from "next/navigation";
import type { Route } from "next";

import { recordAudit } from "@/features/audit/record";
import type { ActionState } from "@/lib/action-state";
import { runFormAction } from "@/lib/action";
import { backend } from "@/lib/backend";
import { publicEnv } from "@/lib/env/public";
import { AppError, unwrap } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { safeRedirectPath } from "@/lib/safe-redirect";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { phoneAuthEnabled } from "./config";
import { authErrorMessage } from "./errors";
import { clearPasswordRecovery, grantPasswordRecovery, hasPasswordRecovery } from "./recovery";
import { landingPathFor } from "./roles";
import {
  passwordChangeSchema,
  passwordResetRequestSchema,
  passwordUpdateSchema,
  phoneCodeSchema,
  signInSchema,
  signUpSchema,
} from "./schemas";
import { requireActiveViewer } from "./session";

type ServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/** Sends a signed-in user to their own area. */
async function enterAccount(
  supabase: ServerClient,
  userId: string,
  next: string | null,
): Promise<never> {
  const profile = unwrap(
    "load role after sign in",
    await supabase.from("profiles").select("role, status").eq("id", userId).single(),
  );
  if (profile.status !== "active") redirect("/account-suspended");
  redirect(landingPathFor(profile.role, next) as Route);
}

export async function signInAction(_: ActionState, formData: FormData): Promise<ActionState> {
  if (backend() === "firebase") {
    return (await import("../auth-firebase/actions")).firebaseSignIn(formData);
  }
  return runFormAction({
    name: "auth.sign_in",
    schema: signInSchema(phoneAuthEnabled()),
    formData,
    handler: async ({ identifier, password, next }) => {
      const supabase = await createSupabaseServerClient();
      const { data, error } = await supabase.auth.signInWithPassword({ ...identifier, password });
      if (error?.code === "phone_not_confirmed" && "phone" in identifier) {
        const resent = await supabase.auth.resend({ type: "sms", phone: identifier.phone });
        if (resent.error) {
          return { status: "error", message: authErrorMessage(resent.error.code, "phone") };
        }
        return {
          status: "success",
          message: "Confirm your phone number to finish signing in.",
          awaitingCode: identifier.phone,
        };
      }
      if (error) {
        return {
          status: "error",
          message: authErrorMessage(error.code, "phone" in identifier ? "phone" : "email"),
        };
      }
      return enterAccount(supabase, data.user.id, safeRedirectPath(next));
    },
  });
}

export async function signUpAction(_: ActionState, formData: FormData): Promise<ActionState> {
  if (backend() === "firebase") {
    return (await import("../auth-firebase/actions")).firebaseSignUp(formData);
  }
  return runFormAction({
    name: "auth.sign_up",
    schema: signUpSchema(phoneAuthEnabled()),
    formData,
    handler: async ({ fullName, identifier, password }) => {
      const supabase = await createSupabaseServerClient();
      // Only the display name. The database always assigns the buyer role.
      const profileData = { full_name: fullName };
      const { data, error } = await supabase.auth.signUp(
        "phone" in identifier
          ? { phone: identifier.phone, password, options: { data: profileData } }
          : {
              email: identifier.email,
              password,
              options: {
                data: profileData,
                emailRedirectTo: `${publicEnv().NEXT_PUBLIC_APP_URL}/auth/confirm`,
              },
            },
      );

      // An existing account gets the same answer as a new one.
      const exists = error?.code === "user_already_exists" || error?.code === "phone_exists";
      if (error && !exists) {
        return {
          status: "error",
          message: authErrorMessage(error.code, "phone" in identifier ? "phone" : "email"),
        };
      }
      // A session is returned only when confirmation is switched off.
      if (data.session) redirect("/buyer");

      return "phone" in identifier
        ? {
            status: "success",
            message: `Enter the code sent to ${identifier.phone}.`,
            awaitingCode: identifier.phone,
          }
        : {
            status: "success",
            message: `Check ${identifier.email} for a link to confirm your account.`,
          };
    },
  });
}

/** Confirms a new phone account, or proves ownership for a password reset. */
export async function verifyPhoneCodeAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "auth.verify_phone_code",
    schema: phoneCodeSchema,
    formData,
    handler: async ({ phone, code, purpose }) => {
      if (!phoneAuthEnabled()) throw new AppError("FORBIDDEN");
      const supabase = await createSupabaseServerClient();
      const { data, error } = await supabase.auth.verifyOtp({ phone, token: code, type: "sms" });
      if (error || !data.user) {
        return { status: "error", message: authErrorMessage(error?.code, "phone") };
      }
      if (purpose === "recovery") {
        await grantPasswordRecovery(data.user.id);
        redirect("/reset-password");
      }
      return enterAccount(supabase, data.user.id, null);
    },
  });
}

export async function requestPasswordResetAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (backend() === "firebase") {
    return (await import("../auth-firebase/actions")).firebaseRequestPasswordReset(formData);
  }
  return runFormAction({
    name: "auth.request_password_reset",
    schema: passwordResetRequestSchema(phoneAuthEnabled()),
    formData,
    handler: async ({ identifier }) => {
      const supabase = await createSupabaseServerClient();

      if ("phone" in identifier) {
        const { error } = await supabase.auth.signInWithOtp({
          phone: identifier.phone,
          options: { shouldCreateUser: false },
        });
        // Failures are not shown: they differ for numbers without an account.
        if (error) logger.warn("Password reset code was not sent", { code: error.code });
        return {
          status: "success",
          message: "If an account exists for that number, a code is on its way.",
          awaitingCode: identifier.phone,
        };
      }

      const { error } = await supabase.auth.resetPasswordForEmail(identifier.email, {
        redirectTo: `${publicEnv().NEXT_PUBLIC_APP_URL}/auth/confirm?next=/reset-password`,
      });
      if (error?.code === "over_email_send_rate_limit") {
        return { status: "error", message: authErrorMessage(error.code) };
      }
      if (error) logger.warn("Password reset request failed", { code: error.code });

      return {
        status: "success",
        message: "If an account exists for that address, a reset link is on its way.",
      };
    },
  });
}

async function endOtherSessions(supabase: ServerClient, userId: string): Promise<boolean> {
  const { error } = await supabase.auth.signOut({ scope: "others" });
  if (error) logger.error("Could not end other sessions", { userId, error });
  return !error;
}

/** Sets a new password after a verified reset link or code. */
export async function updatePasswordAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (backend() === "firebase") {
    return (await import("../auth-firebase/actions")).firebaseUpdatePassword(formData);
  }
  return runFormAction({
    name: "auth.update_password",
    schema: passwordUpdateSchema,
    formData,
    handler: async ({ password }) => {
      const viewer = await requireActiveViewer();
      if (!(await hasPasswordRecovery(viewer.id))) {
        return {
          status: "error",
          message: "This reset session has expired. Request a new reset link.",
        };
      }

      const supabase = await createSupabaseServerClient();
      const { error } = await supabase.auth.updateUser({ password });
      if (error) return { status: "error", message: authErrorMessage(error.code) };

      await clearPasswordRecovery();
      await endOtherSessions(supabase, viewer.id);
      await recordAudit({
        actorId: viewer.id,
        action: "auth.password_changed",
        entityType: "profiles",
        entityId: viewer.id,
      });
      redirect(landingPathFor(viewer.role, null) as Route);
    },
  });
}

/** Changes the password of a signed-in user who knows the current one. */
export async function changePasswordAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (backend() === "firebase") {
    return (await import("../auth-firebase/actions")).firebaseChangePassword(formData);
  }
  return runFormAction({
    name: "auth.change_password",
    schema: passwordChangeSchema,
    formData,
    handler: async ({ currentPassword, password }) => {
      const viewer = await requireActiveViewer();
      const supabase = await createSupabaseServerClient();

      // Proves the current password, and gives the recent sign-in that the auth
      // server requires before a password change.
      const check = await supabase.auth.signInWithPassword(
        viewer.email
          ? { email: viewer.email, password: currentPassword }
          : { phone: viewer.signInPhone ?? "", password: currentPassword },
      );
      if (check.error?.code === "invalid_credentials") {
        return {
          status: "error",
          message: "Check the highlighted fields and try again.",
          fieldErrors: { currentPassword: ["That is not your current password"] },
        };
      }
      if (check.error) return { status: "error", message: authErrorMessage(check.error.code) };

      const { error } = await supabase.auth.updateUser({ password });
      if (error) return { status: "error", message: authErrorMessage(error.code) };

      const ended = await endOtherSessions(supabase, viewer.id);
      await recordAudit({
        actorId: viewer.id,
        action: "auth.password_changed",
        entityType: "profiles",
        entityId: viewer.id,
      });
      return {
        status: "success",
        message: ended
          ? "Password changed. Your other devices have been signed out."
          : "Password changed, but other devices could not be signed out. Try that below.",
      };
    },
  });
}

export async function signOutOtherDevicesAction(): Promise<ActionState> {
  if (backend() === "firebase") {
    return (await import("../auth-firebase/actions")).firebaseSignOutOtherDevices();
  }
  const viewer = await requireActiveViewer();
  const supabase = await createSupabaseServerClient();
  if (!(await endOtherSessions(supabase, viewer.id))) {
    return { status: "error", message: "We could not sign out your other devices. Try again." };
  }
  await recordAudit({
    actorId: viewer.id,
    action: "auth.other_sessions_ended",
    entityType: "profiles",
    entityId: viewer.id,
  });
  return { status: "success", message: "Your other devices have been signed out." };
}

export async function signOutAction() {
  if (backend() === "firebase") {
    return (await import("../auth-firebase/actions")).firebaseSignOut();
  }
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) logger.warn("Sign out reported an error", { code: error.code });
  await clearPasswordRecovery();
  redirect("/login");
}
