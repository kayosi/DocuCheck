"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireRole } from "@/features/auth/session";
import type { ActionState } from "@/lib/action-state";
import { runFormAction } from "@/lib/action";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { applicationSchema, deliveryTimeSchema, rateProposalSchema } from "./schemas";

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
      await requireRole("buyer");
      const supabase = await createSupabaseServerClient();
      unwrap(
        "submit seller application",
        await supabase.rpc("submit_seller_application", {
          p_experience: input.experience,
          p_tools_description: input.toolsDescription,
          p_phone: input.phone,
          p_telegram_username: input.telegramUsername,
          p_delivery_minutes: input.deliveryMinutes,
          p_rates: input.rates,
        }),
      );
      revalidatePath("/", "layout");
      redirect("/buyer/apply?done=submitted");
    },
  });
}

export async function withdrawApplicationAction(): Promise<ActionState> {
  await requireRole("buyer");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("withdraw_seller_application");
  // DC404: already withdrawn or decided. The refreshed page shows which.
  if (error && error.code !== "DC404") {
    unwrap("withdraw seller application", { data: null, error });
  }
  revalidatePath("/", "layout");
  redirect(error ? "/buyer/apply" : "/buyer/apply?done=withdrawn");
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
      await requireRole("seller");
      const supabase = await createSupabaseServerClient();
      unwrap(
        "propose seller rate",
        await supabase.rpc("propose_seller_rate", {
          p_service_type_id: serviceTypeId,
          p_rate_kes_cents: rate,
        }),
      );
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
      await requireRole("seller");
      const supabase = await createSupabaseServerClient();
      unwrap(
        "set delivery time",
        await supabase.rpc("set_delivery_time", { p_delivery_minutes: deliveryMinutes }),
      );
      revalidatePath("/seller", "layout");
      return {
        status: "success",
        message: "Delivery time saved.",
        values: { deliveryMinutes: String(deliveryMinutes) },
      };
    },
  });
}
