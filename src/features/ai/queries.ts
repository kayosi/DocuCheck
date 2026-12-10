import "server-only";

import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import type { PlanService } from "./rules";

// Every read goes through a database function that checks who is asking, so a
// buyer only ever receives their own subscriptions and chats.

const asServices = (value: unknown) => (Array.isArray(value) ? (value as PlanService[]) : []);

export async function listPlans() {
  const supabase = await createSupabaseServerClient();
  const rows = unwrap("list plans", await supabase.rpc("buyer_plans"));
  return rows.map((row) => ({ ...row, services: asServices(row.services) }));
}

export async function listServices() {
  const supabase = await createSupabaseServerClient();
  return unwrap("list services", await supabase.rpc("buyer_ai_services"));
}

export type SubscriptionService = { code: string; name: string; quota: number; used: number };

export async function listMySubscriptions() {
  const supabase = await createSupabaseServerClient();
  const rows = unwrap("list subscriptions", await supabase.rpc("buyer_subscriptions"));
  return rows.map((row) => ({
    ...row,
    services: (Array.isArray(row.services) ? row.services : []) as SubscriptionService[],
  }));
}

export async function listConversations(service: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list conversations",
    await supabase.rpc("buyer_ai_conversations", { p_service: service }),
  );
}

export async function listMessages(conversationId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list messages",
    await supabase.rpc("buyer_ai_messages", { p_conversation_id: conversationId }),
  );
}

export async function listAdminServices() {
  const supabase = await createSupabaseServerClient();
  return unwrap("list admin services", await supabase.rpc("admin_ai_services"));
}

export async function listAdminPlans() {
  const supabase = await createSupabaseServerClient();
  const rows = unwrap("list admin plans", await supabase.rpc("admin_plans"));
  return rows.map((row) => ({
    ...row,
    services: (Array.isArray(row.services) ? row.services : []) as { code: string; quota: number }[],
  }));
}

export async function listAdminSubscriptions() {
  const supabase = await createSupabaseServerClient();
  return unwrap("list subscriptions", await supabase.rpc("admin_subscriptions", { p_limit: 200 }));
}

export async function getSubscriptionSummary() {
  const supabase = await createSupabaseServerClient();
  const rows = unwrap("subscription summary", await supabase.rpc("admin_subscription_summary"));
  return rows[0] ?? null;
}

export async function getAiCostReport(days = 30) {
  const supabase = await createSupabaseServerClient();
  return unwrap("ai cost report", await supabase.rpc("admin_ai_cost_report", { p_days: days }));
}
