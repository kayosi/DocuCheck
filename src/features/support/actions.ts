"use server";

import { revalidatePath } from "next/cache";

import { getViewer,requireRole } from "@/features/auth/session";
import { runDataAction,runFormAction,type ActionResult } from "@/lib/action";
import type { ActionState } from "@/lib/action-state";
import { AppError } from "@/lib/errors";

import { adminReplySchema,supportMessageSchema } from "./rules";
import { ensureVisitorHash } from "./visitor.server";

/** A visitor, signed in or not, sends a chat message. */
export async function sendSupportMessageAction(input: {
  name: string;
  body: string;
}): Promise<ActionResult<{ sent: true }>> {
  return runDataAction("support.send", async () => {
    const parsed = supportMessageSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION", parsed.error.issues[0]?.message ?? "Check your message");
    }
    const viewer = await getViewer();
    const keyHash = await ensureVisitorHash();
    const [core, runtime] = await Promise.all([import("../support-firebase/core"), import("../orders-firebase/runtime")]);
    await core.supportSend(runtime.orderDeps(), { keyHash, userId: viewer?.id ?? null, name: parsed.data.name, body: parsed.data.body });
    return { sent: true as const };
  });
}

export async function replySupportAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "support.reply",
    schema: adminReplySchema,
    formData,
    handler: async ({ conversationId, body }) => {
      const admin = await requireRole("admin");
      const [core, runtime] = await Promise.all([import("../support-firebase/core"), import("../orders-firebase/runtime")]);
      await core.adminReply(runtime.orderDeps(), admin.id, conversationId, body);
      revalidatePath(`/admin/support/${conversationId}`);
      return { status: "success", message: "Reply sent." };
    },
  });
}

export async function closeSupportAction(conversationId: string): Promise<ActionResult<true>> {
  return runDataAction("support.close", async () => {
    await requireRole("admin");
    const [core, runtime] = await Promise.all([import("../support-firebase/core"), import("../orders-firebase/runtime")]);
    await core.adminClose(runtime.orderDeps(), conversationId);
    revalidatePath("/admin/support");
    revalidatePath(`/admin/support/${conversationId}`);
    return true as const;
  });
}
