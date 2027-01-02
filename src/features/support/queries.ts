import "server-only";


import type { SupportMessage } from "./rules";

/** A visitor's own conversation. The hash comes from their cookie. */
export async function visitorThread(
  keyHash: string,
): Promise<{ messages: SupportMessage[]; closed: boolean }> {
  const [core, runtime] = await Promise.all([import("../support-firebase/core"), import("../orders-firebase/runtime")]);
  return core.supportThread(runtime.orderDeps().store, keyHash);
}

export async function listConversations(): Promise<{ awaiting_reply: boolean; display_name: string; id: string; is_account: boolean; last_body: string; last_message_at: string; status: string; }[]> {
  const [core, runtime] = await Promise.all([import("../support-firebase/core"), import("../orders-firebase/runtime")]);
  return (await core.adminConversations(runtime.orderDeps().store)) as never;
}

export async function adminThread(conversationId: string): Promise<{ body: string; created_at: string; display_name: string; from_admin: boolean; id: string; status: string; }[]> {
  const [core, runtime] = await Promise.all([import("../support-firebase/core"), import("../orders-firebase/runtime")]);
  return (await core.adminThread(runtime.orderDeps().store, conversationId)) as never;
}
