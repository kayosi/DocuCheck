"use server";

import { redirect } from "next/navigation";
import type { Route } from "next";

import { recordAudit } from "@/features/audit/record";
import type { ActionState } from "@/lib/action-state";
import { runFormAction } from "@/lib/action";
import { publicEnv } from "@/lib/env/public";
import { unwrap } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { safeRedirectPath } from "@/lib/safe-redirect";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { authErrorMessage } from "./errors";
import { clearPasswordRecovery, hasPasswordRecovery } from "./recovery";
import { landingPathFor } from "./roles";
import {
  passwordResetRequestSchema,
  passwordUpdateSchema,
  signInSchema,
  signUpSchema,
} from "./schemas";
import { requireActiveViewer } from "./session";

export async function signInAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "auth.sign_in",
    schema: signInSchema,
    formData,
    handler: async ({ email, password, next }) => {
      const supabase = await createSupabaseServerClient();
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) return { status: "error", message: authErrorMessage(error.code) };

      const profile = unwrap(
        "load role after sign in",
        await supabase.from("profiles").select("role, status").eq("id", data.user.id).single(),
      );
      if (profile.status !== "active") redirect("/account-suspended");
      redirect(landingPathFor(profile.role, safeRedirectPath(next)) as Route);
    },
  });
}

export async function signUpAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "auth.sign_up",
    schema: signUpSchema,
    formData,
    handler: async ({ fullName, email, password }) => {
      const supabase = await createSupabaseServerClient();
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          // Only the display name. The database always assigns the buyer role.
          data: { full_name: fullName },
          emailRedirectTo: `${publicEnv().NEXT_PUBLIC_APP_URL}/auth/confirm`,
        },
      });

      // An existing address gets the same answer as a new one.
      if (error && error.code !== "user_already_exists") {
        return { status: "error", message: authErrorMessage(error.code) };
      }
      // A session is returned only when email confirmation is switched off.
      if (data.session) redirect("/buyer");

      return {
        status: "success",
        message: `Check ${email} for a link to confirm your account.`,
      };
    },
  });
}

export async function requestPasswordResetAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "auth.request_password_reset",
    schema: passwordResetRequestSchema,
    formData,
    handler: async ({ email }) => {
      const supabase = await createSupabaseServerClient();
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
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

export async function updatePasswordAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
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
      const { error: signOutError } = await supabase.auth.signOut({ scope: "others" });
      if (signOutError) {
        logger.error("Could not end other sessions after password change", {
          userId: viewer.id,
          error: signOutError,
        });
      }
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

export async function signOutAction() {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) logger.warn("Sign out reported an error", { code: error.code });
  await clearPasswordRecovery();
  redirect("/login");
}
