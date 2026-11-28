"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireRole } from "@/features/auth/session";
import type { ActionState } from "@/lib/action-state";
import { runFormAction } from "@/lib/action";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { cancelOrderSchema, placeOrderSchema } from "./schemas";

export async function placeOrderAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "orders.place",
    schema: placeOrderSchema,
    formData,
    handler: async (input) => {
      await requireRole("buyer");
      const supabase = await createSupabaseServerClient();
      const result = await supabase.rpc("place_order", {
        p_upload_id: input.uploadId,
        p_price_id: input.priceId,
        p_exchange_rate_id: input.exchangeRateId,
        p_requires_screenshot: input.requiresScreenshot,
        p_evidence_note: input.evidenceNote,
      });
      // A refusal often means prices changed: show the current ones.
      if (result.error) revalidatePath("/buyer/orders/new");
      const orderId = unwrap("place order", result);
      revalidatePath("/", "layout");
      redirect(`/buyer/orders/${orderId}?done=placed`);
    },
  });
}

export async function cancelOrderAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "orders.cancel",
    schema: cancelOrderSchema,
    formData,
    handler: async ({ orderId }) => {
      await requireRole("buyer");
      const supabase = await createSupabaseServerClient();
      const result = await supabase.rpc("cancel_order", { p_order_id: orderId });
      if (result.error) revalidatePath(`/buyer/orders/${orderId}`);
      unwrap("cancel order", result);
      revalidatePath("/", "layout");
      redirect(`/buyer/orders/${orderId}?done=cancelled`);
    },
  });
}
