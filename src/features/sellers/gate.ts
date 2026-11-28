import "server-only";

import { redirect } from "next/navigation";

import { getSellerProfile } from "./queries";

/**
 * For seller features that need an approved, unsuspended checker. Call after
 * requireRole("seller"). Others are sent to the overview, which explains why.
 */
export async function requireActiveChecker(sellerId: string) {
  const profile = await getSellerProfile(sellerId);
  if (!profile || profile.status !== "active") redirect("/seller");
  return profile;
}
