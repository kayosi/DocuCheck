import "server-only";

import { backend } from "@/lib/backend";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Null unless the caller is the buyer or the checker of this order. */
export async function getChatState(orderId: string) {
  const supabase = await createSupabaseServerClient();
  const rows = unwrap("load chat state", await supabase.rpc("chat_state", { p_order_id: orderId }));
  return rows[0] ?? null;
}

export async function listChatMessages(orderId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list chat messages",
    await supabase.rpc("chat_messages_for", { p_order_id: orderId }),
  );
}

export async function findChatAttachment(uploadId: string) {
  const supabase = await createSupabaseServerClient();
  const rows = unwrap(
    "find chat attachment",
    await supabase.rpc("chat_attachment", { p_upload_id: uploadId }),
  );
  return rows[0] ?? null;
}

/** The administrator's view of a whole conversation. Recorded in the audit log. */
export async function listAdminChat(orderId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap("inspect chat", await supabase.rpc("admin_chat", { p_order_id: orderId }));
}

export async function listFlaggedChats() {
  const supabase = await createSupabaseServerClient();
  return unwrap("list flagged chats", await supabase.rpc("admin_flagged_chats"));
}

export async function listPendingScans() {
  if (backend() === "firebase") {
    const [{ adminPendingScans }, { orderDeps }, { requireRole }] = await Promise.all([
      import("../orders-firebase/reports"), import("../orders-firebase/runtime"), import("../auth/session"),
    ]);
    await requireRole("admin");
    return (await adminPendingScans(orderDeps().store)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap("list pending scans", await supabase.rpc("admin_pending_scans"));
}

export async function findScanFile(kind: string, itemId: string) {
  if (backend() === "firebase") {
    const [{ adminScanFile }, { reportDeps }, { requireRole }] = await Promise.all([
      import("../orders-firebase/reports"), import("../orders-firebase/runtime"), import("../auth/session"),
    ]);
    const admin = await requireRole("admin");
    return (await adminScanFile(reportDeps(), admin.id, kind, itemId)) as never;
  }
  const supabase = await createSupabaseServerClient();
  const rows = unwrap(
    "find file to scan",
    await supabase.rpc("admin_scan_file", { p_kind: kind, p_item_id: itemId }),
  );
  return rows[0] ?? null;
}
