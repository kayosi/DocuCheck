"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireRole } from "@/features/auth/session";
import { dispatchOutboxSoon } from "@/features/outbox/dispatch";
import type { ActionState } from "@/lib/action-state";
import { runFormAction } from "@/lib/action";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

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

export async function reportProblemAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "claims.report_problem",
    schema: orderClaimSchema,
    formData,
    handler: async ({ orderId, category, description }) => {
      await requireRole("buyer");
      const supabase = await createSupabaseServerClient();
      unwrap(
        "open claim",
        await supabase.rpc("open_claim", {
          p_category: category,
          p_description: description,
          p_order_id: orderId,
        }),
      );
      fresh();
      dispatchOutboxSoon();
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
      await requireRole("buyer");
      const supabase = await createSupabaseServerClient();
      unwrap(
        "open help claim",
        await supabase.rpc("open_claim", {
          p_category: category,
          p_description: description,
          p_order_id: orderId,
        }),
      );
      fresh();
      dispatchOutboxSoon();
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
      await requireRole("buyer");
      const supabase = await createSupabaseServerClient();
      unwrap(
        "close claim",
        await supabase.rpc("close_claim_as_buyer", { p_claim_id: claimId }),
      );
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
      await requireRole("buyer");
      const supabase = await createSupabaseServerClient();
      unwrap(
        "reject correction",
        await supabase.rpc("reject_correction", { p_claim_id: claimId, p_note: note }),
      );
      fresh();
      dispatchOutboxSoon();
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
      await requireRole("seller");
      const supabase = await createSupabaseServerClient();
      unwrap(
        "respond to claim",
        await supabase.rpc("respond_to_claim", { p_claim_id: claimId, p_note: note }),
      );
      fresh();
      dispatchOutboxSoon();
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
      await requireRole("admin");
      const supabase = await createSupabaseServerClient();
      const result = await supabase.rpc("admin_resolve_claim", {
        p_claim_id: claimId,
        p_action: action,
        p_note: note,
      });
      if (result.error) revalidatePath(`/admin/claims/${claimId}`);
      unwrap("resolve claim", result);
      fresh();
      dispatchOutboxSoon();
      redirect(`/admin/claims/${claimId}?done=claim-${action}` as Route);
    },
  });
}
