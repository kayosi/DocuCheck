"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireRole } from "@/features/auth/session";
import { runFormAction } from "@/lib/action";
import type { ActionState } from "@/lib/action-state";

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
      const { topups, deps } = await firebaseParts();
      await topups.adminFulfilTopup(deps, { adminId: admin.id, topupId, note });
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
      const { topups, deps } = await firebaseParts();
      await topups.adminFulfilTopupWithReceipt(deps, {
        adminId: admin.id, topupId: input.topupId, note: input.note, currency: input.currency,
        amount: input.amount, receiver: input.receiver, paidAt: new Date(input.paidAt).toISOString(),
      });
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
      const { topups, deps } = await firebaseParts();
      await topups.adminRejectTopup(deps, { adminId: admin.id, topupId, reason });
      revalidatePath("/", "layout");
      redirect("/admin/topups?done=rejected");
    },
  });
}
