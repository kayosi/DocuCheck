import "server-only";


async function fbStore() {
  const [views, runtime] = await Promise.all([import("../orders-firebase/earnings-ops"), import("../orders-firebase/runtime")]);
  return { views, store: runtime.orderDeps().store };
}

export async function listSellerEarnings(sellerId: string): Promise<{ id: string; amount_kes_cents: number; status: "pending" | "held" | "payable" | "paid" | "voided"; hold_reason: string | null; created_at: string; orders: { order_number: number; }; }[]> {
  const { views, store } = await fbStore();
  return (await views.sellerEarningsList(store, sellerId)) as never;
}

export async function listSellerPayouts(sellerId: string): Promise<{ id: string; amount_kes_cents: number; method: string; external_reference: string; paid_at: string; }[]> {
  const { views, store } = await fbStore();
  return (await views.sellerPayoutsList(store, sellerId)) as never;
}
