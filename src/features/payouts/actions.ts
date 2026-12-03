"use server";

import { revalidatePath } from "next/cache";

import { requireRole } from "@/features/auth/session";
import type { ActionState } from "@/lib/action-state";
import { runFormAction } from "@/lib/action";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { recordPayoutSchema } from "./schemas";

export async function recordPayoutAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "payouts.record",
    schema: recordPayoutSchema,
    formData,
    handler: async ({ sellerId, expectedCents, method, reference, note }) => {
      await requireRole("admin");
      const supabase = await createSupabaseServerClient();
      unwrap(
        "record payout",
        await supabase.rpc("admin_record_payout", {
          p_seller_id: sellerId,
          p_expected_kes_cents: expectedCents,
          p_method: method,
          p_reference: reference,
          p_note: note || undefined,
        }),
      );
      revalidatePath("/admin/payouts");
      return { status: "success", message: "Payout recorded." };
    },
  });
}
