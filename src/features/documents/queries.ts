import "server-only";

import { backend } from "@/lib/backend";

import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** A buyer's own document on one of their orders. Storage paths stay server-side. */
async function findBuyerDocumentSupabase(buyerId: string, orderId: string, documentId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "load buyer document",
    await supabase
      .from("documents")
      .select("storage_path, original_filename, scan_status, orders!inner ( order_number )")
      .eq("id", documentId)
      .eq("order_id", orderId)
      .eq("uploaded_by", buyerId)
      .is("deleted_at", null)
      .maybeSingle(),
  );
}

async function listBuyerDocumentsSupabase(buyerId: string, orderId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list buyer documents",
    await supabase
      .from("documents")
      .select("id, original_filename, size_bytes, scan_status, created_at")
      .eq("order_id", orderId)
      .eq("uploaded_by", buyerId)
      .is("deleted_at", null)
      .order("created_at")
      .limit(20),
  );
}

async function fb() {
  const [views, runtime] = await Promise.all([
    import("@/features/orders-firebase/views"),
    import("@/features/orders-firebase/runtime"),
  ]);
  return { views, ...runtime };
}

export async function findBuyerDocument(...args: Parameters<typeof findBuyerDocumentSupabase>): ReturnType<typeof findBuyerDocumentSupabase> {
  if (backend() !== "firebase") return findBuyerDocumentSupabase(...args);
  const { views, orderDeps } = await fb();
  return (await views.findBuyerDocument(orderDeps().store, args[0], args[1], args[2])) as never;
}
export async function listBuyerDocuments(...args: Parameters<typeof listBuyerDocumentsSupabase>): ReturnType<typeof listBuyerDocumentsSupabase> {
  if (backend() !== "firebase") return listBuyerDocumentsSupabase(...args);
  const { views, orderDeps } = await fb();
  return (await views.listBuyerDocuments(orderDeps().store, args[0], args[1])) as never;
}
