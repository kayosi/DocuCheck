import "server-only";

import { requireRole } from "@/features/auth/session";
import { backend } from "@/lib/backend";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import type { PlanService } from "./rules";

// Every read goes through a database function that checks who is asking, so a
// buyer only ever receives their own subscriptions and chats.

async function fb() {
  const [core, runtime] = await Promise.all([import("../ai-firebase/core"), import("../orders-firebase/runtime")]);
  const deps = runtime.orderDeps();
  return { core, deps, store: deps.store, now: deps.now() };
}

const asServices = (value: unknown) => (Array.isArray(value) ? (value as PlanService[]) : []);

export async function listPlans() {
  if (backend() === "firebase") {
    await requireRole("buyer");
    const { core, store } = await fb();
    return (await core.buyerPlans(store)) as never;
  }
  const supabase = await createSupabaseServerClient();
  const rows = unwrap("list plans", await supabase.rpc("buyer_plans"));
  return rows.map((row) => ({ ...row, services: asServices(row.services) }));
}

export async function listServices() {
  if (backend() === "firebase") {
    const user = await requireRole("buyer");
    const { core, store, now } = await fb();
    return (await core.buyerAiServices(store, user.id, now)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap("list services", await supabase.rpc("buyer_ai_services"));
}

export type SubscriptionService = { code: string; name: string; quota: number; used: number };

export async function listMySubscriptions() {
  if (backend() === "firebase") {
    const user = await requireRole("buyer");
    const { core, store, now } = await fb();
    return (await core.buyerSubscriptions(store, user.id, now)) as never;
  }
  const supabase = await createSupabaseServerClient();
  const rows = unwrap("list subscriptions", await supabase.rpc("buyer_subscriptions"));
  return rows.map((row) => ({
    ...row,
    services: (Array.isArray(row.services) ? row.services : []) as SubscriptionService[],
  }));
}

export async function listConversations(service: string) {
  if (backend() === "firebase") {
    const user = await requireRole("buyer");
    const { core, store, now } = await fb();
    return (await core.buyerConversations(store, user.id, service, now)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list conversations",
    await supabase.rpc("buyer_ai_conversations", { p_service: service }),
  );
}

export async function listMessages(conversationId: string) {
  if (backend() === "firebase") {
    const user = await requireRole("buyer");
    const { core, store, now } = await fb();
    return (await core.buyerMessages(store, user.id, conversationId, now)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list messages",
    await supabase.rpc("buyer_ai_messages", { p_conversation_id: conversationId }),
  );
}

export async function listAdminServices() {
  if (backend() === "firebase") {
    await requireRole("admin");
    const { core, deps } = await fb();
    return (await core.adminAiServices(deps)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap("list admin services", await supabase.rpc("admin_ai_services"));
}

export async function listAdminPlans() {
  if (backend() === "firebase") {
    await requireRole("admin");
    const { core, store, now } = await fb();
    return (await core.adminPlans(store, now)) as never;
  }
  const supabase = await createSupabaseServerClient();
  const rows = unwrap("list admin plans", await supabase.rpc("admin_plans"));
  return rows.map((row) => ({
    ...row,
    services: (Array.isArray(row.services) ? row.services : []) as { code: string; quota: number }[],
  }));
}

export async function listAdminSubscriptions() {
  if (backend() === "firebase") {
    await requireRole("admin");
    const { core, store, now } = await fb();
    return (await core.adminSubscriptions(store, now, 200)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap("list subscriptions", await supabase.rpc("admin_subscriptions", { p_limit: 200 }));
}

export async function getSubscriptionSummary() {
  if (backend() === "firebase") {
    await requireRole("admin");
    const { core, store, now } = await fb();
    return (await core.adminSubscriptionSummary(store, now)) as never;
  }
  const supabase = await createSupabaseServerClient();
  const rows = unwrap("subscription summary", await supabase.rpc("admin_subscription_summary"));
  return rows[0] ?? null;
}

export async function getAiCostReport(days = 30) {
  if (backend() === "firebase") {
    await requireRole("admin");
    const { core, store, now } = await fb();
    return (await core.adminAiCostReport(store, now, days)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap("ai cost report", await supabase.rpc("admin_ai_cost_report", { p_days: days }));
}
