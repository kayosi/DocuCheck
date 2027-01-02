import "server-only";

import { z } from "zod";

import { requireRole } from "@/features/auth/session";

async function fbStore() {
  const [views, runtime] = await Promise.all([import("../orders-firebase/earnings-ops"), import("../orders-firebase/runtime")]);
  await requireRole("admin");
  return { views, store: runtime.orderDeps().store };
}

export async function listSalesByDay(days: number): Promise<{ completed_orders: number; day: string; margin_kes_cents: number; sales_kes_cents: number; seller_cost_kes_cents: number; }[]> {
  const { views, store } = await fbStore();
  return (await views.adminSalesReport(store, days, new Date())) as never;
}

export async function listSellerPerformance(): Promise<{ avg_delivery_minutes: number; complaints: number; completed_jobs: number; missed_deadlines: number; missed_last_30_days: number; on_time_percent: number; seller_id: string; seller_name: string; status: string; }[]> {
  const { views, store } = await fbStore();
  return (await views.adminSellerPerformance(store, new Date())) as never;
}

export async function listLateJobs(): Promise<{ due_at: string; kind: string; order_id: string; order_number: number; seller_id: string; seller_name: string; }[]> {
  const { views, store } = await fbStore();
  return (await views.adminLateJobs(store, new Date())) as never;
}

const healthSchema = z.object({
  jobs: z.array(
    z.object({
      job: z.string(),
      ran_at: z.string().nullable(),
      failures: z.number(),
      stale: z.boolean(),
    }),
  ),
  failed_runs: z.array(
    z.object({ job: z.string(), finished_at: z.string(), error: z.string().nullable() }),
  ),
  queued_email: z.number(),
  queued_telegram: z.number(),
  failed_messages_24h: z.number(),
  oldest_queued_minutes: z.number(),
  open_system_cases: z.number(),
  documents_awaiting_scan: z.number(),
  payments_needing_decision: z.number(),
  booking_open: z.boolean().nullable(),
});
export type SystemHealth = z.infer<typeof healthSchema>;

export async function getSystemHealth(): Promise<SystemHealth> {
  const { views, store } = await fbStore();
  return healthSchema.parse(await views.adminSystemHealth(store, new Date()));
}
