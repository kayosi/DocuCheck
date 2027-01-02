"use server";

import { revalidatePath } from "next/cache";

import { requireActiveViewer } from "@/features/auth/session";
import { runFormAction } from "@/lib/action";
import type { ActionState } from "@/lib/action-state";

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
      const [views, runtime] = await Promise.all([import("../orders-firebase/notifications"), import("../orders-firebase/runtime")]);
      await views.markNotificationsRead(runtime.orderDeps().store, viewer.id, upTo, new Date());
      revalidatePath("/", "layout");
      return { status: "success", message: "Marked as read." };
    },
  });
}
