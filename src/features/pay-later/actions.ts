"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireRole } from "@/features/auth/session";
import { runFormAction } from "@/lib/action";
import type { ActionState } from "@/lib/action-state";

import { declinePayLaterSchema,requestPayLaterSchema,setPayLaterSchema,usePayLaterSchema } from "./schemas";

async function firebaseParts() {
  const [pl, { orderDeps }] = await Promise.all([import("../orders-firebase/pay-later"), import("../orders-firebase/runtime")]);
  return { pl, deps: orderDeps() };
}

// Each checks the role here, and the database function checks the caller again.
// The five-order limit, the approval and the repeat-buyer rule are all decided
// in the database, never here.

export async function usePayLaterAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "pay_later.use",
    schema: usePayLaterSchema,
    formData,
    handler: async ({ orderId }) => {
      const viewer = await requireRole("buyer");
      const { pl, deps } = await firebaseParts();
      try {
        await pl.usePayLater(deps, { buyerId: viewer.id, orderId });
      } catch (error) {
        revalidatePath(`/buyer/orders/${orderId}`);
        throw error;
      }
      revalidatePath("/", "layout");
      redirect(`/buyer/orders/${orderId}?done=pay-later`);
    },
  });
}

export async function setPayLaterAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "pay_later.set",
    schema: setPayLaterSchema,
    formData,
    handler: async ({ buyerId, action, reason }) => {
      const admin = await requireRole("admin");
      const { pl, deps } = await firebaseParts();
      await pl.adminSetPayLater(deps, { adminId: admin.id, buyerId, action, reason });
      revalidatePath("/admin/pay-later");
      return {
        status: "success",
        message: action === "approve" ? "Pay later approved." : "Pay later revoked.",
      };
    },
  });
}

export async function requestPayLaterAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "pay_later.request",
    schema: requestPayLaterSchema,
    formData,
    handler: async () => {
      const viewer = await requireRole("buyer");
      const { pl, deps } = await firebaseParts();
      await pl.buyerRequestPayLater(deps, viewer.id);
      revalidatePath("/buyer", "layout");
      return { status: "success", message: "Request sent. We will tell you when it is decided." };
    },
  });
}

export async function declinePayLaterAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "pay_later.decline",
    schema: declinePayLaterSchema,
    formData,
    handler: async ({ buyerId, reason }) => {
      const admin = await requireRole("admin");
      const { pl, deps } = await firebaseParts();
      await pl.adminDeclinePayLaterRequest(deps, { adminId: admin.id, buyerId, reason });
      revalidatePath("/admin/pay-later");
      return { status: "success", message: "Request declined." };
    },
  });
}
