import "server-only";

import { getViewer,requireRole } from "@/features/auth/session";

/** Null unless the caller is the buyer or the checker of this order. */
export async function getChatState(orderId: string): Promise<{ can_write: boolean; order_number: number; seat: string; } | null> {
  const { chat, deps } = await fb();
  const id = await participantId();
  return (id ? await chat.chatState(deps.store, id, orderId) : null) as never;
}

export async function listChatMessages(orderId: string): Promise<{ attachment_id: string; attachment_mime: string; attachment_ready: boolean; attachment_size: number; body: string; created_at: string; message_id: string; sender: string; }[]> {
  const { chat, deps } = await fb();
  const id = await participantId();
  return (id ? await chat.chatMessagesFor(deps.store, id, orderId) : []) as never;
}

export async function findChatAttachment(uploadId: string): Promise<{ mime_type: string; original_filename: string; storage_path: string; } | null> {
  const { chat, deps } = await fb();
  const id = await participantId();
  return (id ? await chat.chatAttachment(deps.store, id, uploadId) : null) as never;
}

/** The administrator's view of a whole conversation. Recorded in the audit log. */
export async function listAdminChat(orderId: string): Promise<{ attachment_id: string; attachment_mime: string; attachment_name: string; attachment_scan: import("@/lib/db-types").Database["public"]["Enums"]["scan_status"]; attachment_size: number; blocked_reason: string; body: string; created_at: string; flag_reason: string; message_id: string; sender_role: string; }[]> {
  const { chat, deps } = await fb();
  const admin = await requireRole("admin");
  return (await chat.adminChat(deps, admin.id, orderId)) as never;
}

export async function listFlaggedChats(): Promise<{ blocked_count: number; flagged_count: number; last_at: string; order_id: string; order_number: number; }[]> {
  const { chat, deps } = await fb();
  await requireRole("admin");
  return (await chat.adminFlaggedChats(deps.store, new Date())) as never;
}

export async function listPendingScans(): Promise<{ item_id: string; kind: string; order_id: string; order_number: number; original_filename: string; size_bytes: number; waiting_since: string; }[]> {
  const [{ adminPendingScans }, { orderDeps }, { requireRole }] = await Promise.all([
    import("../orders-firebase/reports"), import("../orders-firebase/runtime"), import("../auth/session"),
  ]);
  await requireRole("admin");
  return (await adminPendingScans(orderDeps().store)) as never;
}

export async function findScanFile(kind: string, itemId: string): Promise<{ mime_type: string; original_filename: string; storage_path: string; } | null> {
  const [{ adminScanFile }, { reportDeps }, { requireRole }] = await Promise.all([
    import("../orders-firebase/reports"), import("../orders-firebase/runtime"), import("../auth/session"),
  ]);
  const admin = await requireRole("admin");
  return (await adminScanFile(reportDeps(), admin.id, kind, itemId)) as never;
}

async function fb() {
  const [chat, runtime] = await Promise.all([import("../orders-firebase/chat"), import("../orders-firebase/runtime")]);
  return { chat, deps: runtime.reportDeps() };
}
/** The signed-in buyer or checker, or null. */
async function participantId(): Promise<string | null> {
  const viewer = await getViewer();
  return viewer && (viewer.role === "buyer" || viewer.role === "seller") && viewer.status === "active" ? viewer.id : null;
}
