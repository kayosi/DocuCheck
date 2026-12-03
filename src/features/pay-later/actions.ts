"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireRole } from "@/features/auth/session";
import type { ActionState } from "@/lib/action-state";
import { runFormAction } from "@/lib/action";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { setPayLaterSchema, usePayLaterSchema } from "./schemas";

// Each checks the role here, and the database function checks the caller again.
// The five-order limit, the approval and the repeat-buyer rule are all decided
// in the database, never here.

export async function usePayLaterAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "pay_later.use",
    schema: usePayLaterSchema,
    formData,
    handler: async ({ orderId }) => {
      await requireRole("buyer");
      const supabase = await createSupabaseServerClient();
      unwrap("use pay later", await supabase.rpc("use_pay_later", { p_order_id: orderId }));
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
      await requireRole("admin");
      const supabase = await createSupabaseServerClient();
      unwrap(
        "set pay later",
        await supabase.rpc("admin_set_pay_later", {
          p_buyer_id: buyerId,
          p_action: action,
          p_reason: reason || undefined,
        }),
      );
      revalidatePath("/admin/pay-later");
      return {
        status: "success",
        message: action === "approve" ? "Pay later approved." : "Pay later revoked.",
      };
    },
  });
}
