import "server-only";

import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function buyerHomeworkList() {
  const supabase = await createSupabaseServerClient();
  return unwrap("list homework", await supabase.rpc("buyer_homework_list"));
}

export async function adminHomeworkList(status?: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list homework",
    await supabase.rpc("admin_homework_list", { p_status: status ?? undefined }),
  );
}

/** One request, for its owner or an administrator. Null if it is not theirs. */
export async function homeworkRequest(id: string) {
  const supabase = await createSupabaseServerClient();
  const rows = unwrap("read homework", await supabase.rpc("homework_request", { p_id: id }));
  return rows[0] ?? null;
}

export async function homeworkThread(id: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap("read homework chat", await supabase.rpc("homework_thread", { p_id: id }));
}

export async function adminHomeworkFile(id: string) {
  const supabase = await createSupabaseServerClient();
  const rows = unwrap("read homework file", await supabase.rpc("admin_homework_file", { p_id: id }));
  return rows[0] ?? null;
}
