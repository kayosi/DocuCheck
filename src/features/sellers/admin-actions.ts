"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireRole } from "@/features/auth/session";
import type { ActionState } from "@/lib/action-state";
import { runFormAction } from "@/lib/action";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import {
  applicationReviewSchema,
  rateDecisionSchema,
  setRateSchema,
  suspensionSchema,
} from "./schemas";

// Administrator decisions. Each database function checks the administrator,
// makes the change and writes the audit entry in one transaction.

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
      await requireRole("admin");
      const supabase = await createSupabaseServerClient();
      const applicantId = unwrap(
        "review seller application",
        await supabase.rpc("review_seller_application", {
          p_application_id: applicationId,
          p_approve: decision === "approve",
          p_note: note,
        }),
      );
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
      await requireRole("admin");
      const supabase = await createSupabaseServerClient();
      // The checker is taken from the rate itself, not from the submitted form.
      const sellerId = unwrap(
        "decide seller rate",
        await supabase.rpc("decide_seller_rate", {
          p_rate_id: rateId,
          p_approve: decision === "approve",
          p_note: note,
        }),
      );
      finish(
        `/admin/sellers/${sellerId}`,
        decision === "approve" ? "rate-approved" : "rate-rejected",
      );
    },
  });
}

export async function setRateAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "sellers.set_rate",
    schema: setRateSchema,
    formData,
    handler: async ({ sellerId, serviceTypeId, rate, note }) => {
      await requireRole("admin");
      const supabase = await createSupabaseServerClient();
      unwrap(
        "set seller rate",
        await supabase.rpc("set_seller_rate", {
          p_seller_id: sellerId,
          p_service_type_id: serviceTypeId,
          p_rate_kes_cents: rate,
          p_note: note,
        }),
      );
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
      await requireRole("admin");
      const supabase = await createSupabaseServerClient();
      unwrap(
        "suspend seller",
        await supabase.rpc("suspend_seller", { p_seller_id: sellerId, p_reason: note }),
      );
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
      await requireRole("admin");
      const supabase = await createSupabaseServerClient();
      unwrap(
        "reinstate seller",
        await supabase.rpc("reinstate_seller", { p_seller_id: sellerId, p_note: note }),
      );
      finish(`/admin/sellers/${sellerId}`, "reinstated");
    },
  });
}
