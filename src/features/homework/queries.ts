import "server-only";

import { backend } from "@/lib/backend";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

async function fb() {
  const [core, runtime, session] = await Promise.all([import("../homework-firebase/core"), import("../orders-firebase/runtime"), import("@/features/auth/session")]);
  return { core, store: runtime.orderDeps().store, viewer: await session.getViewer() };
}

export async function buyerHomeworkList() {
  if (backend() === "firebase") {
    const { core, store, viewer } = await fb();
    return (viewer ? await core.buyerHomeworkList(store, viewer.id) : []) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap("list homework", await supabase.rpc("buyer_homework_list"));
}

export async function adminHomeworkList(status?: string) {
  if (backend() === "firebase") {
    const { core, store, viewer } = await fb();
    return (viewer?.role === "admin" ? await core.adminHomeworkList(store, status) : []) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list homework",
    await supabase.rpc("admin_homework_list", { p_status: status ?? undefined }),
  );
}

/** One request, for its owner or an administrator. Null if it is not theirs. */
export async function homeworkRequest(id: string) {
  if (backend() === "firebase") {
    const { core, store, viewer } = await fb();
    return (viewer ? await core.homeworkRequest(store, viewer, id) : null) as never;
  }
  const supabase = await createSupabaseServerClient();
  const rows = unwrap("read homework", await supabase.rpc("homework_request", { p_id: id }));
  return rows[0] ?? null;
}

export async function homeworkThread(id: string) {
  if (backend() === "firebase") {
    const { core, store, viewer } = await fb();
    if (!viewer) return [] as never;
    return (await core.homeworkThread(store, viewer, id)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap("read homework chat", await supabase.rpc("homework_thread", { p_id: id }));
}

export async function adminHomeworkFile(id: string) {
  if (backend() === "firebase") {
    const { core, store, viewer } = await fb();
    return (viewer?.role === "admin" ? await core.adminHomeworkFile(store, id) : null) as never;
  }
  const supabase = await createSupabaseServerClient();
  const rows = unwrap("read homework file", await supabase.rpc("admin_homework_file", { p_id: id }));
  return rows[0] ?? null;
}
