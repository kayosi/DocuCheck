"use server";

import { revalidatePath } from "next/cache";

import { requireRole } from "@/features/auth/session";
import { runFormAction } from "@/lib/action";
import type { ActionState } from "@/lib/action-state";

import { recordPayoutSchema } from "./schemas";

export async function recordPayoutAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "payouts.record",
    schema: recordPayoutSchema,
    formData,
    handler: async ({ sellerId, expectedCents, method, reference, note }) => {
      const admin = await requireRole("admin");
      const [{ adminRecordPayout }, { orderDeps }] = await Promise.all([import("../orders-firebase/earnings-ops"), import("../orders-firebase/runtime")]);
      await adminRecordPayout(orderDeps(), { adminId: admin.id, sellerId, expectedKesCents: expectedCents, method, reference, note });
      revalidatePath("/admin/payouts");
      return { status: "success", message: "Payout recorded." };
    },
  });
}
