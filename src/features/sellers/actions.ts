"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireRole } from "@/features/auth/session";
import { runFormAction } from "@/lib/action";
import type { ActionState } from "@/lib/action-state";
import { AppError } from "@/lib/errors";

import { applicationSchema,deliveryTimeSchema,rateProposalSchema } from "./schemas";

async function fb() {
  const [core, runtime] = await Promise.all([import("../sellers-firebase/core"), import("../orders-firebase/runtime")]);
  return { core, deps: runtime.orderDeps() };
}

// Applicant and checker actions. Each checks the role here, and the database
// function it calls checks the caller again using their verified session.

export async function submitApplicationAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "sellers.submit_application",
    schema: applicationSchema,
    formData,
    handler: async (input) => {
      const user = await requireRole("buyer");
      const { core, deps } = await fb();
      await core.submitApplication(deps, { userId: user.id, experience: input.experience, toolsDescription: input.toolsDescription, phone: input.phone, telegramUsername: input.telegramUsername ?? null, deliveryMinutes: input.deliveryMinutes, rates: input.rates });
      revalidatePath("/", "layout");
      redirect("/buyer/apply?done=submitted");
    },
  });
}

export async function withdrawApplicationAction(): Promise<ActionState> {
  const user = await requireRole("buyer");
  const { core, deps } = await fb();
  const failed = await core.withdrawApplication(deps, user.id).then(() => false, (error: unknown) => {
    // Already withdrawn or decided: the refreshed page shows which.
    if (error instanceof AppError && error.code === "NOT_FOUND") return true;
    throw error;
  });
  revalidatePath("/", "layout");
  redirect(failed ? "/buyer/apply" : "/buyer/apply?done=withdrawn");
}

export async function proposeRateAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "sellers.propose_rate",
    schema: rateProposalSchema,
    formData,
    handler: async ({ serviceTypeId, rate }) => {
      const user = await requireRole("seller");
      const { core, deps } = await fb();
      await core.proposeRate(deps, { sellerId: user.id, serviceTypeId, rateKesCents: rate });
      revalidatePath("/seller", "layout");
      return { status: "success", message: "Rate sent for approval." };
    },
  });
}

export async function setDeliveryTimeAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "sellers.set_delivery_time",
    schema: deliveryTimeSchema,
    formData,
    handler: async ({ deliveryMinutes }) => {
      const user = await requireRole("seller");
      const { core, deps } = await fb();
      await core.setDeliveryTime(deps, user.id, deliveryMinutes);
      revalidatePath("/seller", "layout");
      return { status: "success", message: "Delivery time saved.", values: { deliveryMinutes: String(deliveryMinutes) } };
    },
  });
}
