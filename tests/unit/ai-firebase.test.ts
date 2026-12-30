import { beforeEach, describe, expect, it } from "vitest";

import * as ai from "@/features/ai-firebase/core";
import { MemoryStore } from "@/lib/store/memory";

const T0 = new Date("2026-12-26T10:00:00Z");
let clock = T0;
let store: MemoryStore;
const deps = () => ({ store, now: () => clock });
const minutes = (m: number) => { clock = new Date(clock.getTime() + m * 60_000); };
const days = (d: number) => minutes(d * 1440);
const put = (fn: (tx: Parameters<Parameters<MemoryStore["transaction"]>[0]>[0]) => void) => store.transaction(async (tx) => fn(tx));
const credit = (buyer: string, cents: number) => put((tx) => tx.set(`creditBalances/${buyer}`, { balanceKesCents: cents, updatedAt: clock.toISOString() }));
const balance = async (buyer: string) => ((await store.get(`creditBalances/${buyer}`))?.balanceKesCents as number) ?? 0;
let planId = "";
const req = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const buy = (buyer = "b1", n = 1, price = 50_000) => ai.buySubscription(deps(), { buyerId: buyer, planId, expectedPriceKesCents: price, requestId: req(n) });

beforeEach(async () => {
  clock = T0; store = new MemoryStore();
  await put((tx) => {
    tx.create("users/b1", { role: "buyer", status: "active", fullName: "Bea Buyer" });
    tx.create("users/b2", { role: "buyer", status: "active", fullName: "Ben Buyer" });
  });
  await ai.adminSaveAiService(deps(), { adminId: "a1", code: "assistant", name: "AI assistant", description: "Ask questions", provider: "anthropic", model: "model-x", systemPrompt: "You are a careful assistant.", enabled: true });
  planId = await ai.adminSavePlan(deps(), { adminId: "a1", code: "Monthly", name: "Monthly", description: "", priceKesCents: 50_000, durationDays: 30, active: true, services: [{ code: "assistant", quota: 3 }] });
  await credit("b1", 120_000);
});

describe("plans and buying", () => {
  it("shows only plans with a switched-on service, and creates the three built-in services off", async () => {
    expect((await ai.buyerPlans(store)).map((p) => [p.code, p.services.map((s) => s.code)])).toEqual([["monthly", ["assistant"]]]);
    const all = await ai.adminAiServices(deps());
    expect(all.map((s) => [s.code, s.enabled])).toEqual([["assistant", true], ["editor", false], ["design", false]]);
    await ai.adminSaveAiService(deps(), { adminId: "a1", code: "assistant", name: "AI assistant", description: "Ask questions", provider: "anthropic", model: "model-x", systemPrompt: "You are a careful assistant.", enabled: false });
    expect(await ai.buyerPlans(store)).toEqual([]);
  });
  it("refuses to switch a service on without a model, or with an unknown provider", async () => {
    const base = { adminId: "a1", code: "editor", name: "Editor", description: "Edit", provider: "anthropic", model: " ", systemPrompt: "You are an editor.", enabled: true };
    await expect(ai.adminSaveAiService(deps(), base)).rejects.toThrow(/model name/);
    await expect(ai.adminSaveAiService(deps(), { ...base, model: "m", provider: "nope" })).rejects.toThrow(/provider/);
  });
  it("buys a plan with website credit, posts the sale, and notifies once", async () => {
    const id = await buy();
    expect(await balance("b1")).toBe(70_000);
    expect(await store.get(`subscriptions/${id}`)).toMatchObject({ source: "credit", priceKesCents: 50_000, planName: "Monthly" });
    const sale = (await store.query({ collection: "journal", where: [["event", "subscription_sale"]] }))[0]!;
    expect(sale.data.buyerId).toBe("b1");
    expect((await store.query({ collection: "notifications", where: [["kind", "account.subscription_started"]] })).length).toBe(1);
  });
  it("is safe to send twice and charges once", async () => {
    const [a, b] = await Promise.all([buy("b1", 7), buy("b1", 7)].map((p) => p.catch(() => "failed")));
    const again = await buy("b1", 7);
    expect([a, b].filter((x) => x !== "failed").length).toBeGreaterThanOrEqual(1);
    expect(await balance("b1")).toBe(70_000);
    expect(again).toBe(a === "failed" ? b : a);
  });
  it("blocks a changed price, too little credit, a second copy, and allows renewing in the last three days", async () => {
    await expect(buy("b1", 1, 40_000)).rejects.toThrow(/price has changed/);
    await expect(buy("b2", 2)).rejects.toThrow(/not have enough/);
    await buy("b1", 3);
    await expect(buy("b1", 4)).rejects.toThrow(/already have this plan/);
    days(28);
    await buy("b1", 5);
    expect(await balance("b1")).toBe(20_000);
  });
  it("lists a buyer's own subscriptions with usage, and nobody else's", async () => {
    await buy();
    expect((await ai.buyerSubscriptions(store, "b1", clock))[0]).toMatchObject({ plan_name: "Monthly", status: "active", services: [{ code: "assistant", quota: 3, used: 0 }] });
    expect(await ai.buyerSubscriptions(store, "b2", clock)).toEqual([]);
    expect((await ai.buyerAiServices(store, "b1", clock))[0]).toMatchObject({ code: "assistant", remaining: 3 });
    expect((await ai.buyerAiServices(store, "b2", clock))[0]).toMatchObject({ remaining: 0, ends_at: null });
  });
});

describe("private chats", () => {
  const chat = async (buyer = "b1") => ai.startAiConversation(deps(), buyer, "assistant");
  it("needs a plan that includes the service", async () => {
    await expect(chat()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(ai.startAiConversation(deps(), "b1", "editor")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("uses a message per question, returns the answer, and counts down the quota", async () => {
    await buy();
    const c = await chat();
    const begun = await ai.beginAiMessage(deps(), { buyerId: "b1", conversationId: c, content: "  Hello  " });
    expect(begun).toMatchObject({ provider: "anthropic", model: "model-x", history: [{ role: "user", content: "Hello" }] });
    expect((await ai.buyerAiServices(store, "b1", clock))[0]!.remaining).toBe(2);
    await expect(ai.beginAiMessage(deps(), { buyerId: "b1", conversationId: c, content: "again" })).rejects.toThrow(/previous answer/);
    await ai.finishAiMessage(deps(), { buyerId: "b1", usageId: begun.usageId, content: "Hi there", inputTokens: 10, outputTokens: 5 });
    await expect(ai.finishAiMessage(deps(), { buyerId: "b1", usageId: begun.usageId, content: "x" })).rejects.toThrow(/already finished/);
    const messages = await ai.buyerMessages(store, "b1", c, clock);
    expect(messages.map((m) => [m.role, m.content])).toEqual([["user", "Hello"], ["assistant", "Hi there"]]);
    minutes(1);
    const second = await ai.beginAiMessage(deps(), { buyerId: "b1", conversationId: c, content: "More" });
    expect(second.history.map((h) => h.content)).toEqual(["Hello", "Hi there", "More"]);
    expect((await ai.buyerConversations(store, "b1", "assistant", clock))[0]).toMatchObject({ id: c, title: "Hello" });
  });
  it("gives the message back when the provider fails", async () => {
    await buy();
    const c = await chat();
    const begun = await ai.beginAiMessage(deps(), { buyerId: "b1", conversationId: c, content: "Hello" });
    await ai.failAiMessage(deps(), "b1", begun.usageId);
    await ai.failAiMessage(deps(), "b1", begun.usageId);
    expect((await ai.buyerAiServices(store, "b1", clock))[0]!.remaining).toBe(3);
    expect((await store.get(`aiUsage/${begun.usageId}`))!.status).toBe("failed");
  });
  it("stops when the quota is used, and when messages come too quickly", async () => {
    await buy();
    const c = await chat();
    for (let i = 0; i < 3; i++) {
      const b = await ai.beginAiMessage(deps(), { buyerId: "b1", conversationId: c, content: `q${i}` });
      await ai.finishAiMessage(deps(), { buyerId: "b1", usageId: b.usageId, content: "a" });
      minutes(1);
    }
    await expect(ai.beginAiMessage(deps(), { buyerId: "b1", conversationId: c, content: "q4" })).rejects.toThrow(/no messages left/);
  });
  it("limits messages per minute", async () => {
    await put((tx) => { for (let i = 0; i < 6; i++) tx.create(`aiUsage/u${i}`, { buyerId: "b1", status: "done", createdAt: clock.toISOString() }); });
    await buy();
    const c = await chat();
    await expect(ai.beginAiMessage(deps(), { buyerId: "b1", conversationId: c, content: "hi" })).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });
  it("two simultaneous messages take only one place", async () => {
    await buy();
    const c = await chat();
    const results = await Promise.allSettled([1, 2].map((n) => ai.beginAiMessage(deps(), { buyerId: "b1", conversationId: c, content: `m${n}` })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await ai.buyerAiServices(store, "b1", clock))[0]!.remaining).toBe(2);
  });
  it("validates length, ownership and expired plans", async () => {
    await buy();
    const c = await chat();
    await expect(ai.beginAiMessage(deps(), { buyerId: "b1", conversationId: c, content: "   " })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(ai.beginAiMessage(deps(), { buyerId: "b1", conversationId: c, content: "x".repeat(8001) })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(ai.beginAiMessage(deps(), { buyerId: "b2", conversationId: c, content: "hi" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(ai.buyerMessages(store, "b2", c, clock)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(ai.deleteAiConversation(deps(), "b2", c)).rejects.toMatchObject({ code: "NOT_FOUND" });
    days(31);
    await expect(ai.beginAiMessage(deps(), { buyerId: "b1", conversationId: c, content: "hi" })).rejects.toThrow(/no messages left/);
  });
  it("deletes a chat and all its text", async () => {
    await buy();
    const c = await chat();
    const b = await ai.beginAiMessage(deps(), { buyerId: "b1", conversationId: c, content: "secret" });
    await ai.finishAiMessage(deps(), { buyerId: "b1", usageId: b.usageId, content: "answer" });
    await ai.deleteAiConversation(deps(), "b1", c);
    expect(await store.get(`aiConversations/${c}`)).toBeNull();
    expect(await store.query({ collection: "aiMessages" })).toEqual([]);
  });
  it("limits how many chats can be started in a day", async () => {
    await buy();
    for (let i = 0; i < 20; i++) await chat();
    await expect(chat()).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });
});

describe("administrator", () => {
  it("saves plans with unique codes and never changes what was already bought", async () => {
    const id = await buy();
    await ai.adminSavePlan(deps(), { adminId: "a1", planId, code: "ignored", name: "Monthly plus", description: "", priceKesCents: 90_000, durationDays: 60, active: true, services: [{ code: "assistant", quota: 9 }] });
    expect((await store.get(`subscriptions/${id}`))).toMatchObject({ priceKesCents: 50_000, planName: "Monthly", services: [{ code: "assistant", quota: 3 }] });
    expect((await store.get(`aiPlans/${planId}`))!.code).toBe("monthly");
    await expect(ai.adminSavePlan(deps(), { adminId: "a1", code: "MONTHLY", name: "Dup", description: "", priceKesCents: 1000, durationDays: 5, active: true, services: [{ code: "assistant", quota: 1 }] })).rejects.toThrow(/already exists/);
    const bad = { adminId: "a1", code: "x1", name: "X", description: "", priceKesCents: 1000, durationDays: 5, active: true };
    await expect(ai.adminSavePlan(deps(), { ...bad, services: [] })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(ai.adminSavePlan(deps(), { ...bad, services: [{ code: "ghost", quota: 1 }] })).rejects.toThrow(/Unknown service/);
    await expect(ai.adminSavePlan(deps(), { ...bad, durationDays: 400, services: [{ code: "assistant", quota: 1 }] })).rejects.toMatchObject({ code: "VALIDATION" });
    expect((await ai.adminPlans(store, clock))[0]).toMatchObject({ price_kes_cents: 90_000, subscribers: 1 });
  });
  it("grants a subscription with a reason and records no sale", async () => {
    await expect(ai.adminGrantSubscription(deps(), { adminId: "a1", buyerId: "b2", planId, note: " " })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(ai.adminGrantSubscription(deps(), { adminId: "a1", buyerId: "nobody", planId, note: "Gift" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const id = await ai.adminGrantSubscription(deps(), { adminId: "a1", buyerId: "b2", planId, note: "Gift", days: 10 });
    expect(await store.get(`subscriptions/${id}`)).toMatchObject({ source: "admin_grant", priceKesCents: 0, grantedBy: "a1" });
    expect(await store.query({ collection: "journal", where: [["event", "subscription_sale"]] })).toEqual([]);
    expect(await balance("b2")).toBe(0);
    const summary = await ai.adminSubscriptionSummary(store, clock);
    expect(summary).toMatchObject({ active_subscriptions: 1, sold_30d: 1, revenue_30d_kes_cents: 0 });
  });
  it("cancels once, with a reason, and the buyer can no longer use it", async () => {
    const id = await buy();
    const c = await ai.startAiConversation(deps(), "b1", "assistant");
    await expect(ai.adminCancelSubscription(deps(), { adminId: "a1", subscriptionId: id, reason: " " })).rejects.toMatchObject({ code: "VALIDATION" });
    await ai.adminCancelSubscription(deps(), { adminId: "a1", subscriptionId: id, reason: "Abuse" });
    await expect(ai.adminCancelSubscription(deps(), { adminId: "a1", subscriptionId: id, reason: "Again" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(ai.beginAiMessage(deps(), { buyerId: "b1", conversationId: c, content: "hi" })).rejects.toThrow(/no messages left/);
    expect((await ai.adminSubscriptions(store, clock))[0]).toMatchObject({ buyer_name: "Bea Buyer", status: "cancelled", cancelled_reason: "Abuse" });
    expect((await store.query({ collection: "auditLogs", where: [["action", "subscriptions.cancel"]] })).length).toBe(1);
  });
  it("reports the estimated cost from tokens and the prices the administrator entered", async () => {
    await buy();
    const c = await ai.startAiConversation(deps(), "b1", "assistant");
    const b = await ai.beginAiMessage(deps(), { buyerId: "b1", conversationId: c, content: "hi" });
    await ai.finishAiMessage(deps(), { buyerId: "b1", usageId: b.usageId, content: "yo", inputTokens: 2_000_000, outputTokens: 1_000_000 });
    expect((await ai.adminAiCostReport(store, clock))[0]).toMatchObject({ messages: 1, estimated_cost_usd: null });
    await expect(ai.adminSetAiServiceCosts(deps(), { adminId: "a1", code: "assistant", inputUsd: 20_000, outputUsd: 1 })).rejects.toMatchObject({ code: "VALIDATION" });
    await ai.adminSetAiServiceCosts(deps(), { adminId: "a1", code: "assistant", inputUsd: 3, outputUsd: 15 });
    expect((await ai.adminAiCostReport(store, clock, 30))[0]).toMatchObject({ input_tokens: 2_000_000, output_tokens: 1_000_000, estimated_cost_usd: 21 });
    days(31);
    expect((await ai.adminAiCostReport(store, clock, 30))[0]).toMatchObject({ messages: 0, estimated_cost_usd: 0 });
  });
});

describe("scheduled work", () => {
  it("reminds once, three days before the plan ends", async () => {
    await buy();
    expect(await ai.sendSubscriptionExpiryReminders(deps())).toBe(0);
    days(28);
    expect(await ai.sendSubscriptionExpiryReminders(deps())).toBe(1);
    expect(await ai.sendSubscriptionExpiryReminders(deps())).toBe(0);
    expect((await store.query({ collection: "notifications", where: [["kind", "account.subscription_expiring"]] })).length).toBe(1);
  });
  it("deletes chat text after 24 hours and frees a message nobody answered", async () => {
    await buy();
    const c = await ai.startAiConversation(deps(), "b1", "assistant");
    await ai.beginAiMessage(deps(), { buyerId: "b1", conversationId: c, content: "private" });
    minutes(11);
    expect(await ai.purgeExpiredAiChats(deps())).toMatchObject({ stale: 1, messages: 0 });
    expect((await ai.buyerAiServices(store, "b1", clock))[0]!.remaining).toBe(3);
    minutes(24 * 60);
    expect(await ai.purgeExpiredAiChats(deps())).toMatchObject({ messages: 1, conversations: 1, stale: 0 });
    expect(await store.query({ collection: "aiMessages" })).toEqual([]);
    expect(await store.get(`aiConversations/${c}`)).toBeNull();
    expect((await store.query({ collection: "aiUsage" })).length).toBe(1);
  });
});
