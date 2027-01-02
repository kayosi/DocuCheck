import "server-only";



async function fb() {
  const [views, runtime] = await Promise.all([
    import("@/features/orders-firebase/views"),
    import("@/features/orders-firebase/runtime"),
  ]);
  return { views, ...runtime };
}

export async function findBuyerDocument(...args: [buyerId: string, orderId: string, documentId: string]): Promise<{ storage_path: string; original_filename: string; scan_status: "pending" | "clean" | "infected" | "failed"; orders: { order_number: number; }; } | null> {
  const { views, orderDeps } = await fb();
  return (await views.findBuyerDocument(orderDeps().store, args[0], args[1], args[2])) as never;
}
export async function listBuyerDocuments(...args: [buyerId: string, orderId: string]): Promise<{ id: string; original_filename: string; size_bytes: number; scan_status: "pending" | "clean" | "infected" | "failed"; created_at: string; }[]> {
  const { views, orderDeps } = await fb();
  return (await views.listBuyerDocuments(orderDeps().store, args[0], args[1])) as never;
}
