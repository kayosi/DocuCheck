import "server-only";

import { backend } from "@/lib/backend";
import { unwrap } from "@/lib/errors";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import type { SupportMessage } from "./rules";

/** A visitor's own conversation. The hash comes from their cookie. */
export async function visitorThread(
  keyHash: string,
): Promise<{ messages: SupportMessage[]; closed: boolean }> {
  if (backend() === "firebase") {
    const [core, runtime] = await Promise.all([import("../support-firebase/core"), import("../orders-firebase/runtime")]);
    return core.supportThread(runtime.orderDeps().store, keyHash);
  }
  const rows = unwrap(
    "read support chat",
    await createSupabaseAdminClient().rpc("support_thread", { p_key_hash: keyHash }),
  );
  return {
    messages: rows.map((r) => ({
      id: r.id,
      fromAdmin: r.from_admin,
      body: r.body,
      createdAt: r.created_at,
    })),
    closed: rows.at(-1)?.status === "closed",
  };
}

export async function listConversations() {
  if (backend() === "firebase") {
    const [core, runtime] = await Promise.all([import("../support-firebase/core"), import("../orders-firebase/runtime")]);
    return (await core.adminConversations(runtime.orderDeps().store)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap("list support chats", await supabase.rpc("admin_support_conversations"));
}

export async function adminThread(conversationId: string) {
  if (backend() === "firebase") {
    const [core, runtime] = await Promise.all([import("../support-firebase/core"), import("../orders-firebase/runtime")]);
    return (await core.adminThread(runtime.orderDeps().store, conversationId)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "read support chat",
    await supabase.rpc("admin_support_thread", { p_conversation_id: conversationId }),
  );
}
