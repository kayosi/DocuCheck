import "server-only";

import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** A buyer's own document on one of their orders. Storage paths stay server-side. */
export async function findBuyerDocument(buyerId: string, orderId: string, documentId: string) {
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

export async function listBuyerDocuments(buyerId: string, orderId: string) {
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
