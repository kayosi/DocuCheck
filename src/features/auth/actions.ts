"use server";

import type { ActionState } from "@/lib/action-state";
export async function signInAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return (await import("../auth-firebase/actions")).firebaseSignIn(formData);
}

export async function signUpAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return (await import("../auth-firebase/actions")).firebaseSignUp(formData);
}

export async function requestPasswordResetAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return (await import("../auth-firebase/actions")).firebaseRequestPasswordReset(formData);
}

/** Sets a new password after a verified reset link or code. */
export async function updatePasswordAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return (await import("../auth-firebase/actions")).firebaseUpdatePassword(formData);
}

/** Changes the password of a signed-in user who knows the current one. */
export async function changePasswordAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return (await import("../auth-firebase/actions")).firebaseChangePassword(formData);
}

export async function signOutOtherDevicesAction(): Promise<ActionState> {
  return (await import("../auth-firebase/actions")).firebaseSignOutOtherDevices();
}

export async function signOutAction() {
  return (await import("../auth-firebase/actions")).firebaseSignOut();
}
