import "server-only";



async function fb() {
  const [views, runtime] = await Promise.all([
    import("@/features/orders-firebase/views"),
    import("@/features/orders-firebase/runtime"),
  ]);
  return { views, ...runtime };
}

export async function listCheckTypes(...args: [options?: { activeOnly?: boolean; } | undefined]): Promise<{ id: string; name: string; description: string; required_report_kinds: ("ai_report" | "similarity_report" | "screenshot")[]; is_active: boolean; }[]> {
  const { views, orderDeps } = await fb();
  return (await views.listCheckTypes(orderDeps().store, args[0])) as never;
}
