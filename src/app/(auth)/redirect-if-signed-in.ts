import "server-only";

import { redirect } from "next/navigation";

import { homePathFor } from "@/features/auth/roles";
import { getViewer } from "@/features/auth/session";

export async function redirectIfSignedIn() {
  const viewer = await getViewer();
  if (!viewer) return;
  redirect(viewer.status === "active" ? homePathFor(viewer.role) : "/account-suspended");
}
