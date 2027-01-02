"use server";

import { revalidatePath } from "next/cache";

import { requireActiveViewer } from "@/features/auth/session";
import { runFormAction } from "@/lib/action";
import type { ActionState } from "@/lib/action-state";
import { AppError } from "@/lib/errors";

import { profileSchema } from "./schemas";

export async function updateProfileAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "account.update_profile",
    schema: profileSchema,
    formData,
    handler: async ({ fullName, phone }) => {
      const viewer = await requireActiveViewer();
      const runtime = await import("../orders-firebase/runtime");
      const deps = runtime.orderDeps();
      await deps.store.transaction(async (tx) => {
        if (!(await tx.get(`users/${viewer.id}`))) throw new AppError("NOT_FOUND");
        tx.update(`users/${viewer.id}`, { fullName, phone: phone ?? null, updatedAt: deps.now().toISOString() });
      });
      revalidatePath("/", "layout");
      return { status: "success", message: "Profile saved.", values: { fullName, phone: phone ?? "" } };
    },
  });
}
