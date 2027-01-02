import "server-only";

import { requireRole } from "@/features/auth/session";

import type { PlanService } from "./rules";

// Every read goes through a database function that checks who is asking, so a
// buyer only ever receives their own subscriptions and chats.

async function fb() {
  const [core, runtime] = await Promise.all([import("../ai-firebase/core"), import("../orders-firebase/runtime")]);
  const deps = runtime.orderDeps();
  return { core, deps, store: deps.store, now: deps.now() };
}

export async function listPlans(): Promise<{ services: PlanService[]; code: string; description: string; duration_days: number; name: string; plan_id: string; price_kes_cents: number; }[]> {
  await requireRole("buyer");
  const { core, store } = await fb();
  return (await core.buyerPlans(store)) as never;
}

export async function listServices(): Promise<{ code: string; description: string; ends_at: string; kind: string; name: string; remaining: number; }[]> {
  const user = await requireRole("buyer");
  const { core, store, now } = await fb();
  return (await core.buyerAiServices(store, user.id, now)) as never;
}

export type SubscriptionService = { code: string; name: string; quota: number; used: number };

export async function listMySubscriptions(): Promise<{ services: SubscriptionService[]; ends_at: string; id: string; plan_name: string; source: string; starts_at: string; status: string; }[]> {
  const user = await requireRole("buyer");
  const { core, store, now } = await fb();
  return (await core.buyerSubscriptions(store, user.id, now)) as never;
}

export async function listConversations(service: string): Promise<{ expires_at: string; id: string; last_message_at: string; title: string; }[]> {
  const user = await requireRole("buyer");
  const { core, store, now } = await fb();
  return (await core.buyerConversations(store, user.id, service, now)) as never;
}

export async function listMessages(conversationId: string): Promise<{ content: string; created_at: string; expires_at: string; id: number; role: string; }[]> {
  const user = await requireRole("buyer");
  const { core, store, now } = await fb();
  return (await core.buyerMessages(store, user.id, conversationId, now)) as never;
}

export async function listAdminServices(): Promise<{ code: string; description: string; enabled: boolean; kind: string; model: string; name: string; provider: string; sort_order: number; system_prompt: string; }[]> {
  await requireRole("admin");
  const { core, deps } = await fb();
  return (await core.adminAiServices(deps)) as never;
}

export async function listAdminPlans(): Promise<{ services: { code: string; quota: number; }[]; active: boolean; code: string; description: string; duration_days: number; name: string; plan_id: string; price_kes_cents: number; subscribers: number; }[]> {
  await requireRole("admin");
  const { core, store, now } = await fb();
  return (await core.adminPlans(store, now)) as never;
}

export async function listAdminSubscriptions(): Promise<{ buyer_id: string; buyer_name: string; cancelled_reason: string; ends_at: string; id: string; messages_used: number; note: string; plan_name: string; price_kes_cents: number; source: string; starts_at: string; status: string; }[]> {
  await requireRole("admin");
  const { core, store, now } = await fb();
  return (await core.adminSubscriptions(store, now, 200)) as never;
}

export async function getSubscriptionSummary(): Promise<{ active_subscriptions: number; failed_30d: number; messages_30d: number; revenue_30d_kes_cents: number; sold_30d: number; } | null> {
  await requireRole("admin");
  const { core, store, now } = await fb();
  return (await core.adminSubscriptionSummary(store, now)) as never;
}

export async function getAiCostReport(days = 30): Promise<{ estimated_cost_usd: number; input_cost_usd_per_mtok: number; input_tokens: number; messages: number; messages_with_tokens: number; output_cost_usd_per_mtok: number; output_tokens: number; service_code: string; service_name: string; }[]> {
  await requireRole("admin");
  const { core, store, now } = await fb();
  return (await core.adminAiCostReport(store, now, days)) as never;
}
