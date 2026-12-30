"use server";

import { revalidatePath } from "next/cache";

import { requireRole } from "@/features/auth/session";
import { backend } from "@/lib/backend";
import { runDataAction } from "@/lib/action";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** A one-time code, valid for 15 minutes, that proves the chat is this checker's. */
export async function createTelegramCodeAction() {
  return runDataAction("telegram.code", async () => {
    const viewer = await requireRole("seller");
    if (backend() === "firebase") {
      const [{ createTelegramCode }, { orderDeps }] = await Promise.all([import("../orders-firebase/telegram"), import("../orders-firebase/runtime")]);
      return createTelegramCode(orderDeps(), viewer.id);
    }
    const supabase = await createSupabaseServerClient();
    return unwrap("create link code", await supabase.rpc("create_telegram_link_code"));
  });
}

export async function unlinkTelegramAction() {
  return runDataAction("telegram.unlink", async () => {
    const viewer = await requireRole("seller");
    if (backend() === "firebase") {
      const [{ unlinkTelegram }, { orderDeps }] = await Promise.all([import("../orders-firebase/telegram"), import("../orders-firebase/runtime")]);
      await unlinkTelegram(orderDeps(), viewer.id);
      revalidatePath("/seller/account");
      return true;
    }
    const supabase = await createSupabaseServerClient();
    unwrap("unlink telegram", await supabase.rpc("unlink_telegram"));
    revalidatePath("/seller/account");
    return true;
  });
}
