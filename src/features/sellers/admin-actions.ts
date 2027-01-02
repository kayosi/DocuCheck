"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireRole } from "@/features/auth/session";
import { runFormAction } from "@/lib/action";
import type { ActionState } from "@/lib/action-state";

import {
applicationReviewSchema,
rateDecisionSchema,
setRateSchema,
suspensionSchema,
} from "./schemas";

// Administrator decisions. Each database function checks the administrator,
// makes the change and writes the audit entry in one transaction.

async function fb() {
  const [core, runtime, admin] = await Promise.all([import("../sellers-firebase/core"), import("../orders-firebase/runtime"), import("@/lib/firebase/admin")]);
  const deps = runtime.orderDeps();
  return { core, deps, withRole: { ...deps, setRole: (uid: string, role: "buyer" | "seller" | "admin") => admin.adminAuth().setCustomUserClaims(uid, { role }) } };
}

/** Re-renders with a confirmation, for forms that disappear once used. */
function finish(path: `/admin/sellers/${string}`, done: string): never {
  revalidatePath("/", "layout");
  redirect(`${path}?done=${done}`);
}

export async function reviewApplicationAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "sellers.review_application",
    schema: applicationReviewSchema,
    formData,
    handler: async ({ applicationId, decision, note }) => {
      const admin = await requireRole("admin");
      const { core, withRole } = await fb();
      const applicantId = await core.reviewApplication(withRole, { adminId: admin.id, applicationId, approve: decision === "approve", note });
      if (decision === "approve") finish(`/admin/sellers/${applicantId}`, "approved");
      finish(`/admin/sellers/applications/${applicationId}`, "rejected");
    },
  });
}

export async function decideRateAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "sellers.decide_rate",
    schema: rateDecisionSchema,
    formData,
    handler: async ({ rateId, decision, note }) => {
      const admin = await requireRole("admin");
      const { core, deps } = await fb();
      const sellerId = await core.decideRate(deps, { adminId: admin.id, rateId, approve: decision === "approve", note });
      finish(`/admin/sellers/${sellerId}`, decision === "approve" ? "rate-approved" : "rate-rejected");
    },
  });
}

export async function setRateAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "sellers.set_rate",
    schema: setRateSchema,
    formData,
    handler: async ({ sellerId, serviceTypeId, rate, note }) => {
      const admin = await requireRole("admin");
      const { core, deps } = await fb();
      await core.setRate(deps, { adminId: admin.id, sellerId, serviceTypeId, rateKesCents: rate, note });
      revalidatePath("/", "layout");
      return { status: "success", message: "Rate set and approved." };
    },
  });
}

export async function suspendSellerAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "sellers.suspend",
    schema: suspensionSchema,
    formData,
    handler: async ({ sellerId, note }) => {
      const admin = await requireRole("admin");
      const { core, deps } = await fb();
      await core.suspendSeller(deps, { adminId: admin.id, sellerId, reason: note });
      finish(`/admin/sellers/${sellerId}`, "suspended");
    },
  });
}

export async function reinstateSellerAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "sellers.reinstate",
    schema: suspensionSchema,
    formData,
    handler: async ({ sellerId, note }) => {
      const admin = await requireRole("admin");
      const { core, deps } = await fb();
      await core.reinstateSeller(deps, { adminId: admin.id, sellerId, note });
      finish(`/admin/sellers/${sellerId}`, "reinstated");
    },
  });
}
