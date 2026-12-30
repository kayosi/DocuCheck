// AI plans, subscriptions, private chats, usage and costs on the Store (Firestore in
// production). Port of the Supabase functions from the subscriptions migrations.
//
// What the database used to guarantee, and how it is guaranteed here:
//   - a plan can be bought once per request  -> the credit entry key is derived from the request id
//   - credit is never overspent              -> the credit balance document is read and written in the same transaction
//   - the last message of a quota is taken once -> the subscription document holds `used`, read and written together
//   - one question at a time per buyer       -> `aiGuards/{buyerId}` is read and written by every begin
//   - a failed answer gives the message back -> `failAiMessage` lowers `used` in the same transaction as the status
//
// Collections: aiServices, aiPlans, subscriptions, aiConversations, aiMessages, aiUsage, aiGuards.

import { AppError } from "@/lib/errors";
import { writeAudit } from "@/lib/store/audit";
import { keyId, newId } from "@/lib/store/keys";
import { prepareCreditEntry } from "@/lib/store/ledger";
import { claimUnique } from "@/lib/store/unique";
import type { Doc, Store, Tx } from "@/lib/store/types";

import { iso, ms, notify, nairobiTime, type Deps } from "../orders-firebase/engine";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
export const CHAT_LIFETIME_MS = DAY;
export const MAX_MESSAGE_CHARS = 8000;
/** Reads are capped so a report cannot read the whole history. */
export const REPORT_READ_LIMIT = 20_000;

const invalid = (message: string) => new AppError("VALIDATION", message);
const conflict = (message: string) => new AppError("CONFLICT", message);
const missing = (message: string) => new AppError("NOT_FOUND", message);
const forbidden = (message: string) => new AppError("FORBIDDEN", message);
const slow = (message: string) => new AppError("RATE_LIMITED", message);

type PlanService = { code: string; quota: number };
const planServices = (value: unknown): PlanService[] => (Array.isArray(value) ? (value as PlanService[]) : []);
const usedMap = (value: unknown): Record<string, number> => (value && typeof value === "object" ? (value as Record<string, number>) : {});

export const DEFAULT_SERVICES = [
  {
    code: "assistant", name: "AI assistant", kind: "assistant", sortOrder: 10,
    description: "Ask questions, summarise, plan and brainstorm in a private chat.",
    systemPrompt: "You are a careful, honest assistant for students and professionals. Give clear, accurate answers. Say when you are unsure and do not invent sources, quotations or statistics. Do not claim that any tool can prove who wrote a text. Keep answers focused.",
  },
  {
    code: "editor", name: "Grammar and editing", kind: "editor", sortOrder: 20,
    description: "Paste text to fix spelling, grammar and clarity while keeping your meaning.",
    systemPrompt: "You are a writing editor. Correct spelling, grammar, punctuation and clarity in the text the user provides. Keep the author's meaning, voice and facts. Show the corrected text first, then a short list of the main changes. Do not add new claims.",
  },
  {
    code: "design", name: "Design helper", kind: "design", sortOrder: 30,
    description: "Get layout, colour, wording and structure ideas for slides, posters and documents.",
    systemPrompt: "You help people plan visual work such as presentations, posters, CVs and documents. Suggest structure, layout, colour palettes, font pairings and wording. You work in text only and cannot create or edit image files; say so if asked.",
  },
] as const;

/** Creates the three built-in services, switched off, when they do not exist yet. Safe to repeat. */
export async function ensureAiServices(deps: Deps): Promise<void> {
  const at = deps.now().toISOString();
  await deps.store.transaction(async (tx) => {
    const found = await Promise.all(DEFAULT_SERVICES.map((s) => tx.get(`aiServices/${s.code}`)));
    DEFAULT_SERVICES.forEach((s, i) => {
      if (found[i]) return;
      tx.create(`aiServices/${s.code}`, {
        code: s.code, name: s.name, description: s.description, kind: s.kind, provider: "anthropic", model: "",
        systemPrompt: s.systemPrompt, enabled: false, sortOrder: s.sortOrder,
        inputCostUsdPerMtok: null, outputCostUsdPerMtok: null, updatedAt: at,
      });
    });
  });
}

const statusOf = (sub: Doc, nowIso: string): "active" | "expired" | "cancelled" =>
  sub.cancelledAt ? "cancelled" : nowIso >= (sub.endsAt as string) ? "expired" : "active";
const isUsable = (sub: Doc, nowIso: string) => !sub.cancelledAt && nowIso >= (sub.startsAt as string) && nowIso < (sub.endsAt as string);
const services = async (store: Store) => (await store.query({ collection: "aiServices" })).map((r) => r.data);
const byOrder = (a: Doc, b: Doc) => (a.sortOrder as number) - (b.sortOrder as number);

// ---------------------------------------------------------------------------
// Buyer: what is for sale and what the buyer has
// ---------------------------------------------------------------------------

export async function buyerPlans(store: Store) {
  const [plans, all] = await Promise.all([store.query({ collection: "aiPlans", where: [["active", true]] }), services(store)]);
  const live = new Map(all.filter((s) => s.enabled).map((s) => [s.code as string, s]));
  return plans
    .map((p) => {
      const listed = planServices(p.data.services)
        .filter((s) => live.has(s.code))
        .map((s) => ({ code: s.code, name: live.get(s.code)!.name as string, quota: s.quota, sort: live.get(s.code)!.sortOrder as number }))
        .sort((a, b) => a.sort - b.sort)
        .map((x) => ({ code: x.code, name: x.name, quota: x.quota, ...("used" in x ? { used: x.used } : {}) }));
      return { plan_id: p.path.split("/")[1]!, code: p.data.code as string, name: p.data.name as string, description: (p.data.description as string) ?? "", price_kes_cents: p.data.priceKesCents as number, duration_days: p.data.durationDays as number, services: listed };
    })
    .filter((p) => p.services.length > 0)
    .sort((a, b) => a.price_kes_cents - b.price_kes_cents || a.name.localeCompare(b.name));
}

export async function buyerSubscriptions(store: Store, buyerId: string, now: Date) {
  const nowIso = now.toISOString();
  const [rows, all] = await Promise.all([store.query({ collection: "subscriptions", where: [["buyerId", buyerId]], orderBy: ["createdAt", "desc"], limit: 50 }), services(store)]);
  const meta = new Map(all.map((s) => [s.code as string, s]));
  return rows.map((r) => {
    const used = usedMap(r.data.used);
    return {
      id: r.path.split("/")[1]!, plan_name: r.data.planName as string, source: r.data.source as string,
      starts_at: r.data.startsAt as string, ends_at: r.data.endsAt as string, status: statusOf(r.data, nowIso),
      services: planServices(r.data.services)
        .map((s) => ({ code: s.code, name: (meta.get(s.code)?.name as string) ?? s.code, quota: s.quota, used: used[s.code] ?? 0, sort: (meta.get(s.code)?.sortOrder as number) ?? 999 }))
        .sort((a, b) => a.sort - b.sort)
        .map((x) => ({ code: x.code, name: x.name, quota: x.quota, ...("used" in x ? { used: x.used } : {}) })),
    };
  });
}

export async function buyerAiServices(store: Store, buyerId: string, now: Date) {
  const nowIso = now.toISOString();
  const [subs, all] = await Promise.all([store.query({ collection: "subscriptions", where: [["buyerId", buyerId]] }), services(store)]);
  const live = subs.map((r) => r.data).filter((s) => isUsable(s, nowIso));
  return all
    .filter((s) => s.enabled)
    .sort(byOrder)
    .map((a) => {
      let remaining = 0;
      let endsAt: string | null = null;
      for (const sub of live) {
        const item = planServices(sub.services).find((s) => s.code === a.code);
        if (!item) continue;
        remaining += Math.max(item.quota - (usedMap(sub.used)[item.code] ?? 0), 0);
        if (!endsAt || (sub.endsAt as string) > endsAt) endsAt = sub.endsAt as string;
      }
      return { code: a.code as string, name: a.name as string, description: a.description as string, kind: a.kind as string, remaining, ends_at: endsAt };
    });
}

// ---------------------------------------------------------------------------
// Buyer: buying a plan with website credit
// ---------------------------------------------------------------------------

export async function buySubscription(deps: Deps, input: { buyerId: string; planId: string; expectedPriceKesCents: number; requestId: string }): Promise<string> {
  if (!input.requestId) throw invalid("The request could not be identified. Reload the page");
  const at = deps.now().toISOString();
  // The id comes from the request, so sending the same request twice finds the first purchase.
  const subId = keyId(`subscription:${input.buyerId}:${input.requestId}`);
  const creditKey = `subscription:${input.buyerId}:${input.requestId}`;

  return deps.store.transaction(async (tx) => {
    const plan = await tx.get(`aiPlans/${input.planId}`);
    const existingSub = await tx.get(`subscriptions/${subId}`);
    if (existingSub) return subId;
    const all = await tx.query({ collection: "aiServices" });
    const enabled = new Set(all.filter((s) => s.data.enabled).map((s) => s.data.code as string));
    if (!plan || !plan.active || !planServices(plan.services).some((s) => enabled.has(s.code))) throw missing("This plan is not available");
    if (plan.priceKesCents !== input.expectedPriceKesCents) throw conflict("The price has changed. Check it and confirm again");
    const mine = await tx.query({ collection: "subscriptions", where: [["buyerId", input.buyerId], ["planId", input.planId]] });
    const soon = iso(ms(at) + 3 * DAY);
    if (mine.some((r) => !r.data.cancelledAt && (r.data.endsAt as string) > soon)) {
      throw conflict("You already have this plan. You can renew it in its last three days");
    }
    const balance = ((await tx.get(`creditBalances/${input.buyerId}`))?.balanceKesCents as number | undefined) ?? 0;
    if (balance < (plan.priceKesCents as number)) throw conflict("You do not have enough website credit for this plan");

    const entry = await prepareCreditEntry(tx, {
      buyerId: input.buyerId, amountKesCents: -(plan.priceKesCents as number), entryType: "subscription_spend",
      note: `Subscription: ${plan.name as string}`.slice(0, 500), idempotencyKey: creditKey, createdBy: input.buyerId, at,
    });
    if (entry.replay) return subId;
    entry.apply();
    const days = plan.durationDays as number;
    tx.create(`subscriptions/${subId}`, {
      buyerId: input.buyerId, planId: input.planId, planName: plan.name, source: "credit", priceKesCents: plan.priceKesCents,
      grantedBy: null, note: null, startsAt: at, endsAt: iso(ms(at) + days * DAY), cancelledAt: null, cancelledReason: null,
      expiryReminderSentAt: null, services: planServices(plan.services), used: {}, createdAt: at,
    });
    notify(tx, input.buyerId, "account.subscription_started", "Your subscription is active",
      `${plan.name as string} is active for ${days} days. Chats are deleted automatically 24 hours after each message.`, `subscription-started:${subId}`, at);
    return subId;
  });
}

// ---------------------------------------------------------------------------
// Buyer: private chats
// ---------------------------------------------------------------------------

export async function startAiConversation(deps: Deps, buyerId: string, service: string): Promise<string> {
  const at = deps.now().toISOString();
  return deps.store.transaction(async (tx) => {
    const svc = await tx.get(`aiServices/${service}`);
    if (!svc || !svc.enabled) throw missing("This service is not available right now");
    const subs = await tx.query({ collection: "subscriptions", where: [["buyerId", buyerId]] });
    if (!subs.some((r) => isUsable(r.data, at) && planServices(r.data.services).some((s) => s.code === service))) {
      throw forbidden("Your plan does not include this service");
    }
    const recent = await tx.query({ collection: "aiConversations", where: [["buyerId", buyerId], ["serviceCode", service]], orderBy: ["createdAt", "desc"], limit: 20 });
    const since = iso(ms(at) - DAY);
    if (recent.filter((r) => (r.data.createdAt as string) > since).length >= 20) throw slow("You have started many chats today. Continue one of them");
    const id = newId();
    tx.create(`aiConversations/${id}`, { buyerId, serviceCode: service, title: null, createdAt: at, lastMessageAt: at, messageCount: 0 });
    return id;
  });
}

export async function buyerConversations(store: Store, buyerId: string, service: string, now: Date) {
  const since = iso(now.getTime() - CHAT_LIFETIME_MS);
  const rows = await store.query({ collection: "aiConversations", where: [["buyerId", buyerId], ["serviceCode", service]], orderBy: ["lastMessageAt", "desc"], limit: 30 });
  return rows
    .filter((r) => (r.data.lastMessageAt as string) > since)
    .map((r) => ({ id: r.path.split("/")[1]!, title: (r.data.title as string | null) ?? null, last_message_at: r.data.lastMessageAt as string, expires_at: iso(ms(r.data.lastMessageAt) + CHAT_LIFETIME_MS) }));
}

export async function buyerMessages(store: Store, buyerId: string, conversationId: string, now: Date) {
  const conv = await store.get(`aiConversations/${conversationId}`);
  if (!conv || conv.buyerId !== buyerId) throw missing("Conversation not found");
  const nowIso = now.toISOString();
  const rows = await store.query({ collection: "aiMessages", where: [["conversationId", conversationId]], orderBy: ["seq", "asc"], limit: 500 });
  return rows
    .filter((r) => (r.data.expiresAt as string) > nowIso)
    .map((r) => ({ id: r.data.seq as number, role: r.data.role as string, content: r.data.content as string, created_at: r.data.createdAt as string, expires_at: r.data.expiresAt as string }));
}

export type BegunMessage = { usageId: string; serviceCode: string; provider: string; model: string; systemPrompt: string; history: { role: string; content: string }[] };

/** Step one: checks the plan, uses one message from the quota and stores the buyer's text. */
export async function beginAiMessage(deps: Deps, input: { buyerId: string; conversationId: string; content: string }): Promise<BegunMessage> {
  const body = input.content.trim();
  if (body.length < 1 || body.length > MAX_MESSAGE_CHARS) throw invalid(`Write between 1 and ${MAX_MESSAGE_CHARS} characters`);
  const at = deps.now().toISOString();
  return deps.store.transaction(async (tx) => {
    const conv = await tx.get(`aiConversations/${input.conversationId}`);
    if (!conv || conv.buyerId !== input.buyerId) throw missing("Conversation not found");
    const svc = await tx.get(`aiServices/${conv.serviceCode as string}`);
    if (!svc || !svc.enabled) throw conflict("This service is not available right now");
    // Every begin reads and writes this document, so two at once cannot both pass the checks below.
    const guard = await tx.get(`aiGuards/${input.buyerId}`);
    const reserved = await tx.query({ collection: "aiUsage", where: [["buyerId", input.buyerId], ["status", "reserved"]] });
    if (reserved.some((r) => (r.data.createdAt as string) > iso(ms(at) - 5 * MINUTE))) {
      throw conflict("Wait for the previous answer before sending another message");
    }
    const recent = await tx.query({ collection: "aiUsage", where: [["buyerId", input.buyerId]], orderBy: ["createdAt", "desc"], limit: 6 });
    if (recent.filter((r) => (r.data.createdAt as string) > iso(ms(at) - MINUTE)).length >= 6) throw slow("You are sending messages too quickly. Wait a minute");

    const subs = await tx.query({ collection: "subscriptions", where: [["buyerId", input.buyerId]] });
    const code = conv.serviceCode as string;
    const pick = subs
      .filter((r) => isUsable(r.data, at))
      .filter((r) => {
        const item = planServices(r.data.services).find((s) => s.code === code);
        return item && (usedMap(r.data.used)[code] ?? 0) < item.quota;
      })
      .sort((a, b) => String(a.data.endsAt).localeCompare(String(b.data.endsAt)))[0];
    if (!pick) throw conflict("Your plan has no messages left for this service");

    const earlier = await tx.query({ collection: "aiMessages", where: [["conversationId", input.conversationId]], orderBy: ["seq", "desc"], limit: 20 });
    const history = earlier
      .filter((r) => (r.data.expiresAt as string) > at)
      .reverse()
      .map((r) => ({ role: r.data.role as string, content: r.data.content as string }));
    history.push({ role: "user", content: body });

    const seq = ((conv.messageCount as number | undefined) ?? 0) + 1;
    const usageId = newId();
    tx.create(`aiMessages/${newId()}`, { conversationId: input.conversationId, buyerId: input.buyerId, seq, role: "user", content: body, createdAt: at, expiresAt: iso(ms(at) + CHAT_LIFETIME_MS) });
    tx.update(`aiConversations/${input.conversationId}`, { lastMessageAt: at, title: (conv.title as string | null) ?? body.slice(0, 60), messageCount: seq });
    tx.create(`aiUsage/${usageId}`, {
      buyerId: input.buyerId, subscriptionId: pick.path.split("/")[1], serviceCode: code, conversationId: input.conversationId,
      status: "reserved", inputChars: body.length, outputChars: 0, inputTokens: null, outputTokens: null, createdAt: at, finishedAt: null,
    });
    tx.update(pick.path, { used: { ...usedMap(pick.data.used), [code]: (usedMap(pick.data.used)[code] ?? 0) + 1 } });
    tx.set(`aiGuards/${input.buyerId}`, { lastBeganAt: at, previous: (guard?.lastBeganAt as string | undefined) ?? null });
    return { usageId, serviceCode: code, provider: svc.provider as string, model: svc.model as string, systemPrompt: svc.systemPrompt as string, history };
  });
}

/** Step two: stores the provider's answer and closes the usage record. */
export async function finishAiMessage(deps: Deps, input: { buyerId: string; usageId: string; content: string; inputTokens?: number | null; outputTokens?: number | null }): Promise<void> {
  const answer = input.content.trim().slice(0, 20_000);
  const at = deps.now().toISOString();
  const tokens = (n: number | null | undefined) => (typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 10_000_000 ? n : null);
  await deps.store.transaction(async (tx) => {
    const usage = await tx.get(`aiUsage/${input.usageId}`);
    if (!usage || usage.buyerId !== input.buyerId) throw missing("Message not found");
    if (usage.status !== "reserved") throw conflict("This message was already finished");
    if (answer === "") throw conflict("The service returned an empty answer");
    const conv = usage.conversationId ? await tx.get(`aiConversations/${usage.conversationId as string}`) : null;
    if (conv) {
      const seq = ((conv.messageCount as number | undefined) ?? 0) + 1;
      tx.create(`aiMessages/${newId()}`, { conversationId: usage.conversationId, buyerId: input.buyerId, seq, role: "assistant", content: answer, createdAt: at, expiresAt: iso(ms(at) + CHAT_LIFETIME_MS) });
      tx.update(`aiConversations/${usage.conversationId as string}`, { lastMessageAt: at, messageCount: seq });
    }
    tx.update(`aiUsage/${input.usageId}`, { status: "done", outputChars: answer.length, finishedAt: at, inputTokens: tokens(input.inputTokens), outputTokens: tokens(input.outputTokens) });
  });
}

/** The provider did not answer: the message does not count against the plan. */
export async function failAiMessage(deps: Deps, buyerId: string, usageId: string): Promise<void> {
  const at = deps.now().toISOString();
  await deps.store.transaction(async (tx) => {
    const usage = await tx.get(`aiUsage/${usageId}`);
    if (!usage || usage.buyerId !== buyerId || usage.status !== "reserved") return;
    await prepareFree(tx, usage, usageId, at).then((free) => free());
  });
}

async function prepareFree(tx: Tx, usage: Doc, usageId: string, at: string): Promise<() => void> {
  const sub = await tx.get(`subscriptions/${usage.subscriptionId as string}`);
  return () => {
    tx.update(`aiUsage/${usageId}`, { status: "failed", finishedAt: at });
    if (sub) {
      const used = usedMap(sub.used);
      const code = usage.serviceCode as string;
      tx.update(`subscriptions/${usage.subscriptionId as string}`, { used: { ...used, [code]: Math.max((used[code] ?? 0) - 1, 0) } });
    }
  };
}

export async function deleteAiConversation(deps: Deps, buyerId: string, conversationId: string): Promise<void> {
  const conv = await deps.store.get(`aiConversations/${conversationId}`);
  if (!conv || conv.buyerId !== buyerId) throw missing("Conversation not found");
  await removeConversation(deps.store, conversationId);
}

async function removeConversation(store: Store, conversationId: string): Promise<void> {
  // Messages first, in small steps, then the conversation, so a stop part-way leaves nothing readable behind it.
  for (;;) {
    const gone = await store.transaction(async (tx) => {
      const rows = await tx.query({ collection: "aiMessages", where: [["conversationId", conversationId]], limit: 200 });
      rows.forEach((r) => tx.delete(r.path));
      return rows.length;
    });
    if (gone < 200) break;
  }
  await store.transaction(async (tx) => {
    if (await tx.get(`aiConversations/${conversationId}`)) tx.delete(`aiConversations/${conversationId}`);
  });
}

// ---------------------------------------------------------------------------
// Administrator
// ---------------------------------------------------------------------------

export async function adminAiServices(deps: Deps) {
  await ensureAiServices(deps);
  return (await services(deps.store)).sort(byOrder).map((a) => ({
    code: a.code as string, name: a.name as string, description: a.description as string, kind: a.kind as string, provider: a.provider as string,
    model: a.model as string, system_prompt: a.systemPrompt as string, enabled: a.enabled as boolean, sort_order: a.sortOrder as number,
    input_cost_usd_per_mtok: (a.inputCostUsdPerMtok as number | null) ?? null, output_cost_usd_per_mtok: (a.outputCostUsdPerMtok as number | null) ?? null,
  }));
}

export async function adminSaveAiService(deps: Deps, input: { adminId: string; code: string; name: string; description: string; provider: string; model: string; systemPrompt: string; enabled: boolean }): Promise<void> {
  if (!["anthropic", "openai"].includes(input.provider)) throw invalid("Choose a provider from the list");
  const model = input.model.trim();
  if (input.enabled && model === "") throw invalid("Enter the model name before switching the service on");
  const at = deps.now().toISOString();
  await ensureAiServices(deps);
  await deps.store.transaction(async (tx) => {
    const current = await tx.get(`aiServices/${input.code}`);
    if (!current) throw missing("Service not found");
    tx.update(`aiServices/${input.code}`, {
      name: input.name.trim(), description: input.description.trim(), provider: input.provider, model,
      systemPrompt: input.systemPrompt.trim(), enabled: input.enabled, updatedAt: at,
    });
    writeAudit(tx, { actorId: input.adminId, action: "ai_services.save", entityType: "aiServices", entityId: input.code, details: { enabled: input.enabled, provider: input.provider, model, wasEnabled: current.enabled === true }, at });
  });
}

export async function adminSetAiServiceCosts(deps: Deps, input: { adminId: string; code: string; inputUsd: number | null; outputUsd: number | null }): Promise<void> {
  for (const v of [input.inputUsd, input.outputUsd]) {
    if (v !== null && (!Number.isFinite(v) || v < 0 || v > 10_000)) throw invalid("Enter a price from 0 to 10,000 USD per million tokens");
  }
  const round = (v: number | null) => (v === null ? null : Math.round(v * 10_000) / 10_000);
  const at = deps.now().toISOString();
  await deps.store.transaction(async (tx) => {
    if (!(await tx.get(`aiServices/${input.code}`))) throw missing("Service not found");
    tx.update(`aiServices/${input.code}`, { inputCostUsdPerMtok: round(input.inputUsd), outputCostUsdPerMtok: round(input.outputUsd), updatedAt: at });
    writeAudit(tx, { actorId: input.adminId, action: "ai_services.costs", entityType: "aiServices", entityId: input.code, details: { inputUsd: round(input.inputUsd), outputUsd: round(input.outputUsd) }, at });
  });
}

export async function adminPlans(store: Store, now: Date) {
  const nowIso = now.toISOString();
  const [plans, subs] = await Promise.all([store.query({ collection: "aiPlans" }), store.query({ collection: "subscriptions", orderBy: ["createdAt", "desc"], limit: REPORT_READ_LIMIT })]);
  const counts = new Map<string, number>();
  for (const s of subs) if (!s.data.cancelledAt && (s.data.endsAt as string) > nowIso) counts.set(s.data.planId as string, (counts.get(s.data.planId as string) ?? 0) + 1);
  return plans
    .map((p) => {
      const id = p.path.split("/")[1]!;
      return {
        plan_id: id, code: p.data.code as string, name: p.data.name as string, description: (p.data.description as string) ?? "", price_kes_cents: p.data.priceKesCents as number,
        duration_days: p.data.durationDays as number, active: p.data.active as boolean,
        services: [...planServices(p.data.services)].sort((a, b) => a.code.localeCompare(b.code)), subscribers: counts.get(id) ?? 0,
      };
    })
    .sort((a, b) => a.price_kes_cents - b.price_kes_cents || a.name.localeCompare(b.name));
}

export async function adminSavePlan(deps: Deps, input: { adminId: string; planId?: string; code: string; name: string; description: string; priceKesCents: number; durationDays: number; active: boolean; services: PlanService[] }): Promise<string> {
  if (!Array.isArray(input.services) || input.services.length === 0) throw invalid("Choose at least one service for the plan");
  if (new Set(input.services.map((s) => s.code)).size !== input.services.length) throw invalid("A service is listed twice");
  for (const s of input.services) if (!Number.isInteger(s.quota) || s.quota < 1 || s.quota > 100_000) throw invalid("Each service needs a message quota of at least 1");
  if (!Number.isSafeInteger(input.priceKesCents) || input.priceKesCents <= 0) throw invalid("The price must be more than zero");
  if (!Number.isInteger(input.durationDays) || input.durationDays < 1 || input.durationDays > 366) throw invalid("Choose between 1 and 366 days");
  const code = input.code.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{1,40}$/.test(code)) throw invalid("Use 2 to 41 letters, numbers, - or _");
  const at = deps.now().toISOString();
  await ensureAiServices(deps);
  return deps.store.transaction(async (tx) => {
    for (const s of input.services) if (!(await tx.get(`aiServices/${s.code}`))) throw invalid("Unknown service in the plan");
    const id = input.planId || newId();
    const current = input.planId ? await tx.get(`aiPlans/${id}`) : null;
    if (input.planId && !current) throw missing("Plan not found");
    const fields = { name: input.name.trim(), description: input.description.trim(), priceKesCents: input.priceKesCents, durationDays: input.durationDays, active: input.active, services: input.services.map((s) => ({ code: s.code, quota: s.quota })), updatedAt: at };
    if (current) tx.update(`aiPlans/${id}`, fields);
    else {
      claimUnique(tx, "ai-plan-code", code, { planId: id }, { caseInsensitive: true });
      tx.create(`aiPlans/${id}`, { code, createdAt: at, ...fields });
    }
    writeAudit(tx, { actorId: input.adminId, action: current ? "subscription_plans.update" : "subscription_plans.create", entityType: "aiPlans", entityId: id, details: { price: input.priceKesCents, days: input.durationDays, active: input.active, services: input.services.map((s) => `${s.code}:${s.quota}`).join(",") }, at });
    return id;
  }).catch((error: unknown) => {
    if (error instanceof AppError && /already exists/i.test(error.message)) throw conflict("A plan with this code already exists");
    throw error;
  });
}

export async function adminGrantSubscription(deps: Deps, input: { adminId: string; buyerId: string; planId: string; note: string; days?: number | null }): Promise<string> {
  const reason = input.note.trim();
  if (reason === "") throw invalid("Give a reason for granting this subscription");
  const at = deps.now().toISOString();
  return deps.store.transaction(async (tx) => {
    const buyer = await tx.get(`users/${input.buyerId}`);
    if (!buyer || buyer.role !== "buyer" || buyer.status !== "active") throw missing("Buyer not found");
    const plan = await tx.get(`aiPlans/${input.planId}`);
    if (!plan) throw missing("Plan not found");
    const days = input.days ?? (plan.durationDays as number);
    if (!Number.isInteger(days) || days < 1 || days > 366) throw invalid("Choose between 1 and 366 days");
    if (planServices(plan.services).length === 0) throw conflict("This plan has no services");
    const id = newId();
    tx.create(`subscriptions/${id}`, {
      buyerId: input.buyerId, planId: input.planId, planName: plan.name, source: "admin_grant", priceKesCents: 0, grantedBy: input.adminId, note: reason.slice(0, 500),
      startsAt: at, endsAt: iso(ms(at) + days * DAY), cancelledAt: null, cancelledReason: null, expiryReminderSentAt: null, services: planServices(plan.services), used: {}, createdAt: at,
    });
    notify(tx, input.buyerId, "account.subscription_started", "Your subscription is active", `${plan.name as string} is active for ${days} days. Chats are deleted automatically 24 hours after each message.`, `subscription-started:${id}`, at);
    writeAudit(tx, { actorId: input.adminId, action: "subscriptions.grant", entityType: "subscriptions", entityId: id, details: { buyerId: input.buyerId, days, reason: reason.slice(0, 200) }, at });
    return id;
  });
}

export async function adminCancelSubscription(deps: Deps, input: { adminId: string; subscriptionId: string; reason: string }): Promise<void> {
  const reason = input.reason.trim();
  if (reason === "") throw invalid("Give a reason for cancelling");
  const at = deps.now().toISOString();
  await deps.store.transaction(async (tx) => {
    const sub = await tx.get(`subscriptions/${input.subscriptionId}`);
    if (!sub) throw missing("Subscription not found");
    if (sub.cancelledAt) throw conflict("This subscription is already cancelled");
    tx.update(`subscriptions/${input.subscriptionId}`, { cancelledAt: at, cancelledReason: reason.slice(0, 500) });
    writeAudit(tx, { actorId: input.adminId, action: "subscriptions.cancel", entityType: "subscriptions", entityId: input.subscriptionId, details: { reason: reason.slice(0, 500) }, at });
    notify(tx, sub.buyerId as string, "account.subscription_cancelled", "Your subscription was cancelled", `${sub.planName as string} was cancelled. Reason: ${reason.slice(0, 300)}`, `subscription-cancelled:${input.subscriptionId}`, at);
  });
}

export async function adminSubscriptions(store: Store, now: Date, limit = 100) {
  const nowIso = now.toISOString();
  const rows = await store.query({ collection: "subscriptions", orderBy: ["createdAt", "desc"], limit: Math.min(Math.max(limit, 1), 500) });
  const names = new Map<string, string>();
  for (const id of new Set(rows.map((r) => r.data.buyerId as string))) names.set(id, ((await store.get(`users/${id}`))?.fullName as string | undefined) ?? "Unknown");
  return rows.map((r) => ({
    id: r.path.split("/")[1]!, buyer_id: r.data.buyerId as string, buyer_name: names.get(r.data.buyerId as string)!, plan_name: r.data.planName as string, source: r.data.source as string,
    price_kes_cents: r.data.priceKesCents as number, starts_at: r.data.startsAt as string, ends_at: r.data.endsAt as string, status: statusOf(r.data, nowIso),
    messages_used: Object.values(usedMap(r.data.used)).reduce((n, v) => n + v, 0), note: (r.data.note as string | null) ?? null, cancelled_reason: (r.data.cancelledReason as string | null) ?? null,
  }));
}

export async function adminSubscriptionSummary(store: Store, now: Date) {
  const nowIso = now.toISOString();
  const since = iso(now.getTime() - 30 * DAY);
  const [subs, usage] = await Promise.all([
    store.query({ collection: "subscriptions", orderBy: ["createdAt", "desc"], limit: REPORT_READ_LIMIT }),
    store.query({ collection: "aiUsage", orderBy: ["createdAt", "desc"], limit: REPORT_READ_LIMIT }),
  ]);
  const recent = subs.filter((s) => (s.data.createdAt as string) > since);
  const recentUsage = usage.filter((u) => (u.data.createdAt as string) > since);
  return {
    active_subscriptions: subs.filter((s) => !s.data.cancelledAt && (s.data.endsAt as string) > nowIso).length,
    sold_30d: recent.length,
    revenue_30d_kes_cents: recent.filter((s) => s.data.source === "credit").reduce((n, s) => n + (s.data.priceKesCents as number), 0),
    messages_30d: recentUsage.filter((u) => u.data.status === "done").length,
    failed_30d: recentUsage.filter((u) => u.data.status === "failed").length,
  };
}

export async function adminAiCostReport(store: Store, now: Date, days = 30) {
  const span = Math.min(Math.max(Math.trunc(days) || 30, 1), 365);
  const since = iso(now.getTime() - span * DAY);
  const [all, usage] = await Promise.all([services(store), store.query({ collection: "aiUsage", orderBy: ["createdAt", "desc"], limit: REPORT_READ_LIMIT })]);
  const recent = usage.map((u) => u.data).filter((u) => (u.createdAt as string) > since && u.status === "done");
  return all.sort(byOrder).map((a) => {
    const mine = recent.filter((u) => u.serviceCode === a.code);
    const inTok = mine.reduce((n, u) => n + ((u.inputTokens as number | null) ?? 0), 0);
    const outTok = mine.reduce((n, u) => n + ((u.outputTokens as number | null) ?? 0), 0);
    const pin = (a.inputCostUsdPerMtok as number | null) ?? null;
    const pout = (a.outputCostUsdPerMtok as number | null) ?? null;
    return {
      service_code: a.code as string, service_name: a.name as string, messages: mine.length,
      messages_with_tokens: mine.filter((u) => u.inputTokens !== null && u.outputTokens !== null).length,
      input_tokens: inTok, output_tokens: outTok, input_cost_usd_per_mtok: pin, output_cost_usd_per_mtok: pout,
      estimated_cost_usd: pin === null || pout === null ? null : Math.round(((inTok * pin) / 1_000_000 + (outTok * pout) / 1_000_000) * 10_000) / 10_000,
    };
  });
}

// ---------------------------------------------------------------------------
// Scheduled work
// ---------------------------------------------------------------------------

/** Tells buyers whose plan ends within three days, once each. Returns how many were told. */
export async function sendSubscriptionExpiryReminders(deps: Deps): Promise<number> {
  const at = deps.now().toISOString();
  const soon = iso(ms(at) + 3 * DAY);
  const due = (await deps.store.query({ collection: "subscriptions", where: [["cancelledAt", null], ["expiryReminderSentAt", null]], limit: 500 }))
    .filter((r) => (r.data.endsAt as string) > at && (r.data.endsAt as string) <= soon)
    .sort((a, b) => String(a.data.endsAt).localeCompare(String(b.data.endsAt)))
    .slice(0, 200);
  let sent = 0;
  for (const row of due) {
    const done = await deps.store.transaction(async (tx) => {
      const sub = await tx.get(row.path);
      if (!sub || sub.cancelledAt || sub.expiryReminderSentAt) return false;
      const id = row.path.split("/")[1]!;
      notify(tx, sub.buyerId as string, "account.subscription_expiring", "Your AI plan ends soon", `${sub.planName as string} ends on ${nairobiTime(sub.endsAt as string)}. Open AI services to renew.`, `subscription-expiring:${id}`, at);
      tx.update(row.path, { expiryReminderSentAt: at });
      return true;
    });
    if (done) sent += 1;
  }
  return sent;
}

/**
 * Deletes chat text older than 24 hours and the chats it belonged to, and frees a message the
 * provider never answered. Messages are removed first so text never outlives its chat.
 */
export async function purgeExpiredAiChats(deps: Deps): Promise<{ messages: number; conversations: number; stale: number }> {
  const store = deps.store;
  const now = deps.now().toISOString();
  let messages = 0;
  for (;;) {
    const gone = await store.transaction(async (tx) => {
      const rows = await tx.query({ collection: "aiMessages", orderBy: ["expiresAt", "asc"], limit: 200 });
      const old = rows.filter((r) => (r.data.expiresAt as string) <= now);
      old.forEach((r) => tx.delete(r.path));
      return old.length;
    });
    messages += gone;
    if (gone < 200) break;
  }
  const cutoff = iso(ms(now) - CHAT_LIFETIME_MS);
  const stale = await store.query({ collection: "aiConversations", orderBy: ["lastMessageAt", "asc"], limit: 200 });
  let conversations = 0;
  for (const row of stale.filter((r) => (r.data.lastMessageAt as string) <= cutoff)) {
    await removeConversation(store, row.path.split("/")[1]!);
    conversations += 1;
  }
  const reserved = await store.query({ collection: "aiUsage", where: [["status", "reserved"]], limit: 200 });
  let freed = 0;
  for (const row of reserved.filter((r) => (r.data.createdAt as string) <= iso(ms(now) - 10 * MINUTE))) {
    const did = await store.transaction(async (tx) => {
      const usage = await tx.get(row.path);
      if (!usage || usage.status !== "reserved") return false;
      (await prepareFree(tx, usage, row.path.split("/")[1]!, now))();
      return true;
    });
    if (did) freed += 1;
  }
  return { messages, conversations, stale: freed };
}
