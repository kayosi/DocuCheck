"use server";

import { revalidatePath } from "next/cache";

import { requireRole } from "@/features/auth/session";
import { runFormAction } from "@/lib/action";
import type { ActionState } from "@/lib/action-state";

import { checkTypeActiveSchema,checkTypeSchema } from "./schemas";

async function firebaseParts() {
  const [catalog, { orderDeps }] = await Promise.all([
    import("../orders-firebase/catalog-admin"),
    import("../orders-firebase/runtime"),
  ]);
  return { catalog, deps: orderDeps() };
}

export async function createCheckTypeAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "catalog.create_check_type",
    schema: checkTypeSchema,
    formData,
    handler: async ({ code, name, description, required }) => {
      const admin = await requireRole("admin");
      const { catalog, deps } = await firebaseParts();
      await catalog.createCheckType(deps, { adminId: admin.id, code, name, description, required });
      revalidatePath("/", "layout");
      return { status: "success", message: `${name} added.` };
    },
  });
}

export async function setCheckTypeActiveAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "catalog.set_check_type_active",
    schema: checkTypeActiveSchema,
    formData,
    handler: async ({ serviceTypeId, active }) => {
      const admin = await requireRole("admin");
      const { catalog, deps } = await firebaseParts();
      await catalog.setCheckTypeActive(deps, { adminId: admin.id, serviceTypeId, active });
      revalidatePath("/", "layout");
      return { status: "success" };
    },
  });
}
