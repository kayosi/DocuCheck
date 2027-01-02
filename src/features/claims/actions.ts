"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireRole } from "@/features/auth/session";
import { runFormAction } from "@/lib/action";
import type { ActionState } from "@/lib/action-state";

import {
buyerCloseSchema,
helpClaimSchema,
orderClaimSchema,
rejectCorrectionSchema,
resolveClaimSchema,
sellerResponseSchema,
} from "./schemas";

import type { Route } from "next";

// Each checks the role here, and the database function checks the caller's
// relation to the claim again using their verified session.

const fresh = () => revalidatePath("/", "layout");

async function fb() {
  const [claims, runtime] = await Promise.all([import("../orders-firebase/claims"), import("../orders-firebase/runtime")]);
  return { claims, deps: runtime.orderDeps() };
}

export async function reportProblemAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "claims.report_problem",
    schema: orderClaimSchema,
    formData,
    handler: async ({ orderId, category, description }) => {
      const viewer = await requireRole("buyer");
      const { claims, deps } = await fb();
      await claims.openClaim(deps, { buyerId: viewer.id, orderId, category, description });
      fresh();
      redirect(`/buyer/orders/${orderId}?done=problem-reported` as Route);
    },
  });
}

export async function requestHelpAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "claims.request_help",
    schema: helpClaimSchema,
    formData,
    handler: async ({ orderId, category, description }) => {
      const viewer = await requireRole("buyer");
      const { claims, deps } = await fb();
      await claims.openClaim(deps, { buyerId: viewer.id, orderId, category, description });
      fresh();
      redirect("/buyer/help?done=help-sent" as Route);
    },
  });
}

export async function closeClaimAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "claims.close",
    schema: buyerCloseSchema,
    formData,
    handler: async ({ orderId, claimId }) => {
      const viewer = await requireRole("buyer");
      const { claims, deps } = await fb();
      await claims.closeClaimAsBuyer(deps, { buyerId: viewer.id, claimId });
      fresh();
      redirect(`/buyer/orders/${orderId}?done=problem-closed` as Route);
    },
  });
}

export async function rejectCorrectionAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "claims.reject_correction",
    schema: rejectCorrectionSchema,
    formData,
    handler: async ({ orderId, claimId, note }) => {
      const viewer = await requireRole("buyer");
      const { claims, deps } = await fb();
      await claims.rejectCorrection(deps, { buyerId: viewer.id, claimId, note });
      fresh();
      redirect(`/buyer/orders/${orderId}?done=problem-escalated` as Route);
    },
  });
}

export async function respondToClaimAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "claims.respond",
    schema: sellerResponseSchema,
    formData,
    handler: async ({ orderId, claimId, note }) => {
      const viewer = await requireRole("seller");
      const { claims, deps } = await fb();
      await claims.respondToClaim(deps, { sellerId: viewer.id, claimId, note });
      fresh();
      redirect(`/seller/jobs/${orderId}?done=claim-answered` as Route);
    },
  });
}

export async function resolveClaimAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "claims.resolve",
    schema: resolveClaimSchema,
    formData,
    handler: async ({ claimId, action, note }) => {
      const viewer = await requireRole("admin");
      const { claims, deps } = await fb();
      await claims.adminResolveClaim(deps, { adminId: viewer.id, claimId, action, note });
      fresh();
      redirect(`/admin/claims/${claimId}?done=claim-${action}` as Route);
    },
  });
}
