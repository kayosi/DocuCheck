import "server-only";



async function fb() {
  const [views, runtime] = await Promise.all([
    import("@/features/orders-firebase/views"),
    import("@/features/orders-firebase/runtime"),
  ]);
  return { views, ...runtime };
}

export async function listCurrentPrices(): Promise<{ id: string; service_type_id: string; turnaround_minutes: number; price_kes_cents: number; service_types: { name: string; }; }[]> {
  const { views, orderDeps } = await fb();
  return (await views.listCurrentPrices(orderDeps().store)) as never;
}
export async function getCurrentExchangeRate(): Promise<{ id: number; kes_per_usdt: number; created_at: string; } | null> {
  const { views, orderDeps } = await fb();
  return (await views.getCurrentExchangeRate(orderDeps().store)) as never;
}
export async function listPaymentMethods(): Promise<{ id: string; currency: "KES" | "USDT"; name: string; receiver: string; instructions: string; provider: string; created_at: string; }[]> {
  const { views, orderDeps } = await fb();
  return (await views.listPaymentMethods(orderDeps().store)) as never;
}
