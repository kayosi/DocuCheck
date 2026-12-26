import "server-only";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { cache } from "react";

import { AppError, unwrap } from "@/lib/errors";
import { backend } from "@/lib/backend";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { decideAccess, type AccountStatus, type Role } from "./roles";

export type Viewer = {
  id: string;
  /** Empty for an account that signs in with a phone number. */
  email: string;
  signInPhone: string | null;
  role: Role;
  status: AccountStatus;
  fullName: string;
  phone: string | null;
};

/**
 * The signed-in user, verified with the auth server. The role comes from the
 * database, never from the browser or token metadata. Cached per request.
 */
export const getViewer = cache(async (): Promise<Viewer | null> => {
  if (backend() === "firebase") {
    const { currentAccount } = await import("@/lib/firebase/session");
    const account = await currentAccount();
    if (!account) return null;
    return {
      id: account.uid,
      email: account.email ?? "",
      signInPhone: null,
      role: account.role,
      status: account.status,
      fullName: account.fullName,
      phone: account.phone,
    };
  }
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (isAuthRetryableFetchError(error)) {
    throw new AppError("UNAVAILABLE", undefined, { cause: error });
  }
  if (error || !data.user) return null;

  const profile = unwrap(
    "load viewer profile",
    await supabase
      .from("profiles")
      .select("id, role, status, full_name, phone")
      .eq("id", data.user.id)
      .maybeSingle(),
  );
  if (!profile) {
    throw new AppError("INTERNAL", undefined, {
      cause: new Error(`Auth user ${data.user.id} has no profile`),
    });
  }

  return {
    id: profile.id,
    email: data.user.email ?? "",
    // The auth server stores phone numbers without the leading "+".
    signInPhone: data.user.phone ? `+${data.user.phone.replace(/^\+/, "")}` : null,
    role: profile.role,
    status: profile.status,
    fullName: profile.full_name,
    phone: profile.phone,
  };
});

/**
 * Call at the top of every protected page and server action. Layouts do not
 * re-run on every navigation, so a layout check alone is not enough.
 */
export async function requireRole(role: Role): Promise<Viewer> {
  const viewer = await getViewer();
  const decision = decideAccess(viewer, role);
  if (!decision.allow) redirect(decision.redirectTo);
  return viewer!;
}

/** For actions available to any active account. */
export async function requireActiveViewer(): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  if (viewer.status !== "active") redirect("/account-suspended");
  return viewer;
}
