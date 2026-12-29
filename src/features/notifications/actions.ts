"use server";

import { revalidatePath } from "next/cache";

import { requireActiveViewer } from "@/features/auth/session";
import type { ActionState } from "@/lib/action-state";
import { backend } from "@/lib/backend";
import { runFormAction } from "@/lib/action";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { z } from "zod";

// `upTo` is the newest message the page showed, so that anything arriving while
// the person reads stays unread.
const markReadSchema = z.object({ upTo: z.iso.datetime({ offset: true }) });

export async function markNotificationsReadAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "notifications.mark_read",
    schema: markReadSchema,
    formData,
    handler: async ({ upTo }) => {
      const viewer = await requireActiveViewer();
      if (backend() === "firebase") {
        const [views, runtime] = await Promise.all([import("../orders-firebase/notifications"), import("../orders-firebase/runtime")]);
        await views.markNotificationsRead(runtime.orderDeps().store, viewer.id, upTo, new Date());
        revalidatePath("/", "layout");
        return { status: "success", message: "Marked as read." };
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "mark notifications read",
        await supabase
          .from("notifications")
          .update({ read_at: new Date().toISOString() })
          .eq("user_id", viewer.id)
          .eq("channel", "in_app")
          .is("read_at", null)
          .lte("created_at", upTo),
      );
      revalidatePath("/", "layout");
      return { status: "success", message: "Marked as read." };
    },
  });
}
