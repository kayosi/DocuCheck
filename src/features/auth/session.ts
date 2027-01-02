import "server-only";

import { redirect } from "next/navigation";
import { cache } from "react";


import { decideAccess,type AccountStatus,type Role } from "./roles";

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
