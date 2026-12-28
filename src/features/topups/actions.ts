"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireRole } from "@/features/auth/session";
import type { ActionState } from "@/lib/action-state";
import { runFormAction } from "@/lib/action";
import { backend } from "@/lib/backend";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import {
  fulfilTopupSchema,
  receiptTopupSchema,
  rejectTopupSchema,
  requestTopupSchema,
} from "./schemas";

async function firebaseParts() {
  const [topups, { orderDeps }] = await Promise.all([
    import("../orders-firebase/topups"),
    import("../orders-firebase/runtime"),
  ]);
  return { topups, deps: orderDeps() };
}

// The buyer only asks. The administrator decides, and credit is worth what the
// payment record is worth, never what the buyer typed.

export async function requestTopupAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "topup.request",
    schema: requestTopupSchema,
    formData,
    handler: async (input) => {
      const viewer = await requireRole("buyer");
      if (backend() === "firebase") {
        const { topups, deps } = await firebaseParts();
        await topups.buyerRequestTopup(deps, {
          buyerId: viewer.id, currency: input.currency, amount: input.amount, transactionId: input.transactionId,
          payerNote: input.payerNote, requestId: input.requestId,
        });
        revalidatePath("/buyer/credit");
        return {
          status: "success",
          message: "Request sent. Credit is added once the administrator confirms your payment.",
        };
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "request top-up",
        await supabase.rpc("buyer_request_topup", {
          p_currency: input.currency,
          p_amount: input.amount as unknown as number,
          p_transaction_id: input.transactionId,
          p_payer_note: input.payerNote,
          p_request_id: input.requestId,
        }),
      );
      revalidatePath("/buyer/credit");
      return {
        status: "success",
        message: "Request sent. Credit is added once the administrator confirms your payment.",
      };
    },
  });
}

export async function fulfilTopupAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "topup.fulfil",
    schema: fulfilTopupSchema,
    formData,
    handler: async ({ topupId, note }) => {
      const admin = await requireRole("admin");
      if (backend() === "firebase") {
        const { topups, deps } = await firebaseParts();
        await topups.adminFulfilTopup(deps, { adminId: admin.id, topupId, note });
        revalidatePath("/", "layout");
        redirect("/admin/topups?done=credited");
      }
      const supabase = await createSupabaseServerClient();
      unwrap("credit top-up", await supabase.rpc("admin_fulfil_topup", { p_topup_id: topupId, p_note: note }));
      revalidatePath("/", "layout");
      redirect("/admin/topups?done=credited");
    },
  });
}

export async function receiptTopupAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "topup.receipt",
    schema: receiptTopupSchema,
    formData,
    handler: async (input) => {
      const admin = await requireRole("admin");
      if (backend() === "firebase") {
        const { topups, deps } = await firebaseParts();
        await topups.adminFulfilTopupWithReceipt(deps, {
          adminId: admin.id, topupId: input.topupId, note: input.note, currency: input.currency,
          amount: input.amount, receiver: input.receiver, paidAt: new Date(input.paidAt).toISOString(),
        });
        revalidatePath("/", "layout");
        redirect("/admin/topups?done=credited");
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "record receipt for top-up",
        await supabase.rpc("admin_fulfil_topup_with_receipt", {
          p_topup_id: input.topupId,
          p_currency: input.currency,
          p_amount: input.amount as unknown as number,
          p_receiver: input.receiver,
          p_paid_at: input.paidAt,
          p_note: input.note,
        }),
      );
      revalidatePath("/", "layout");
      redirect("/admin/topups?done=credited");
    },
  });
}

export async function rejectTopupAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "topup.reject",
    schema: rejectTopupSchema,
    formData,
    handler: async ({ topupId, reason }) => {
      const admin = await requireRole("admin");
      if (backend() === "firebase") {
        const { topups, deps } = await firebaseParts();
        await topups.adminRejectTopup(deps, { adminId: admin.id, topupId, reason });
        revalidatePath("/", "layout");
        redirect("/admin/topups?done=rejected");
      }
      const supabase = await createSupabaseServerClient();
      unwrap("reject top-up", await supabase.rpc("admin_reject_topup", { p_topup_id: topupId, p_reason: reason }));
      revalidatePath("/", "layout");
      redirect("/admin/topups?done=rejected");
    },
  });
}
