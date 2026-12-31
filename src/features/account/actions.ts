"use server";

import { revalidatePath } from "next/cache";

import { requireActiveViewer } from "@/features/auth/session";
import type { ActionState } from "@/lib/action-state";
import { runFormAction } from "@/lib/action";
import { backend } from "@/lib/backend";
import { AppError, unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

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
      if (backend() === "firebase") {
        const runtime = await import("../orders-firebase/runtime");
        const deps = runtime.orderDeps();
        await deps.store.transaction(async (tx) => {
          if (!(await tx.get(`users/${viewer.id}`))) throw new AppError("NOT_FOUND");
          tx.update(`users/${viewer.id}`, { fullName, phone: phone ?? null, updatedAt: deps.now().toISOString() });
        });
        revalidatePath("/", "layout");
        return { status: "success", message: "Profile saved.", values: { fullName, phone: phone ?? "" } };
      }
      const supabase = await createSupabaseServerClient();
      // The user's own session: row level security limits this to their profile,
      // and column privileges limit it to these two fields.
      unwrap(
        "update own profile",
        await supabase
          .from("profiles")
          .update({ full_name: fullName, phone })
          .eq("id", viewer.id)
          .select("id")
          .single(),
      );
      revalidatePath("/", "layout");
      return {
        status: "success",
        message: "Profile saved.",
        values: { fullName, phone: phone ?? "" },
      };
    },
  });
}
