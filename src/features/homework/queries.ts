import "server-only";


async function fb() {
  const [core, runtime, session] = await Promise.all([import("../homework-firebase/core"), import("../orders-firebase/runtime"), import("@/features/auth/session")]);
  return { core, store: runtime.orderDeps().store, viewer: await session.getViewer() };
}

export async function buyerHomeworkList(): Promise<{ agreed_cents: number; awaiting_reply_from: string; created_at: string; currency: string; due_at: string; id: string; last_activity_at: string; notes: string; status: string; }[]> {
  const { core, store, viewer } = await fb();
  return (viewer ? await core.buyerHomeworkList(store, viewer.id) : []) as never;
}

export async function adminHomeworkList(status?: string): Promise<{ agreed_cents: number; awaiting_reply_from: string; buyer_name: string; currency: string; due_at: string; id: string; last_activity_at: string; latest_offer_cents: number; notes: string; status: string; }[]> {
  const { core, store, viewer } = await fb();
  return (viewer?.role === "admin" ? await core.adminHomeworkList(store, status) : []) as never;
}

/** One request, for its owner or an administrator. Null if it is not theirs. */
export async function homeworkRequest(id: string): Promise<{ agreed_cents: number; awaiting_reply_from: string; buyer_id: string; buyer_name: string; closed_reason: string; created_at: string; currency: string; due_at: string; file_name: string; file_scan_status: string; has_file: boolean; id: string; last_activity_at: string; notes: string; paid_at: string; paid_cents: number; paid_method: string; paid_reference: string; payment_claimed_at: string; status: string; } | null> {
  const { core, store, viewer } = await fb();
  return (viewer ? await core.homeworkRequest(store, viewer, id) : null) as never;
}

export async function homeworkThread(id: string): Promise<{ amount_cents: number; body: string; created_at: string; from_admin: boolean; id: string; kind: string; payment_method: string; payment_reference: string; }[]> {
  const { core, store, viewer } = await fb();
  if (!viewer) return [] as never;
  return (await core.homeworkThread(store, viewer, id)) as never;
}

export async function adminHomeworkFile(id: string): Promise<{ original_filename: string; scan_status: string; storage_path: string; } | null> {
  const { core, store, viewer } = await fb();
  return (viewer?.role === "admin" ? await core.adminHomeworkFile(store, id) : null) as never;
}
