import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createPaymentKit, type PaymentKit } from "./payments-kit";

// Phase 9: subscriptions to Academic Tools Hub's own AI services. These tests state the
// rules that matter: money goes through the ledger, quotas cannot be overdrawn,
// chats are private and short-lived, and nobody else can read them.

type Plan = { plan_id: string; services: { code: string; quota: number }[] };

describe("subscriptions and private AI chats", () => {
  let kit: PaymentKit;
  beforeAll(async () => {
    kit = await createPaymentKit();
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  const admin = () => kit.admin;
  const save = (code: string, enabled: boolean, model = "test-model") =>
    kit.call(admin(), "admin_save_ai_service", code, `Name ${code}`, "A description", "anthropic", model, "You help with writing tasks.", enabled);
  const plan = (code: string, price: number, days: number, services: [string, number][], active = true) =>
    kit.call(
      admin(),
      "admin_save_plan",
      code,
      `Plan ${code}`,
      "",
      price,
      days,
      active,
      JSON.stringify(services.map(([c, quota]) => ({ code: c, quota }))),
    ) as Promise<string>;
  const funded = async (cents: number) => {
    const buyer = await kit.fx.buyer();
    if (cents > 0) await kit.grant(buyer, cents);
    return buyer;
  };
  const buy = (buyer: string, planId: string, price: number, request = randomUUID()) =>
    kit.call(buyer, "buy_subscription", planId, price, request) as Promise<string>;
  const subscriptionCount = async (buyer: string) =>
    Number((await kit.row("select count(*) as n from public.subscriptions where buyer_id = $1", [buyer])).n);

  const begin = async (buyer: string, conversation: string, text = "Hello") =>
    (await kit.run(buyer, "select * from public.begin_ai_message($1, $2)", [conversation, text]))[0]!;
  const finish = (buyer: string, usage: string, text = "An answer") =>
    kit.call(buyer, "finish_ai_message", usage, text);
  const converse = async (buyer: string, service: string) =>
    (await kit.call(buyer, "start_ai_conversation", service)) as string;

  let bundle: string;
  let editorOnly: string;

  describe("setup", () => {
    it("starts with three services, all switched off, and nothing for sale", async () => {
      const services = await kit.run(admin(), "select code, enabled from public.admin_ai_services()");
      expect(services).toEqual([
        { code: "assistant", enabled: false },
        { code: "editor", enabled: false },
        { code: "design", enabled: false },
      ]);
      const buyer = await kit.fx.buyer();
      expect(await kit.run(buyer, "select * from public.buyer_ai_services()")).toEqual([]);
    });

    it("refuses to switch a service on without a model", async () => {
      await expect(save("assistant", true, "  ")).rejects.toMatchObject({ code: "DC422" });
    });

    it("shows buyers only plans with services that are switched on", async () => {
      await save("assistant", true);
      await save("editor", true);
      bundle = await plan("bundle", 100000, 30, [["assistant", 50], ["editor", 50], ["design", 50]]);
      editorOnly = await plan("editor-only", 40000, 30, [["editor", 3]]);
      const buyer = await kit.fx.buyer();
      const plans = (await kit.run(buyer, "select * from public.buyer_plans()")) as Plan[];
      const shown = plans.find((p) => p.plan_id === bundle)!;
      expect(shown.services.map((s) => s.code).sort()).toEqual(["assistant", "editor"]);
      expect(plans.map((p) => p.plan_id)).toContain(editorOnly);
    });

    it("keeps buyers and checkers out of the administrator's functions", async () => {
      const buyer = await kit.fx.buyer();
      const seller = await kit.fx.seller();
      for (const who of [buyer, seller]) {
        await expect(kit.run(who, "select * from public.admin_plans()")).rejects.toMatchObject({ code: "DC403" });
        await expect(kit.run(who, "select * from public.admin_subscriptions()")).rejects.toMatchObject({ code: "DC403" });
      }
      await expect(kit.run(seller, "select * from public.buyer_plans()")).rejects.toMatchObject({ code: "DC403" });
    });
  });

  describe("buying with website credit", () => {
    it("refuses when the credit is short and changes nothing", async () => {
      const buyer = await funded(50000);
      await expect(buy(buyer, bundle, 100000)).rejects.toMatchObject({ code: "DC409" });
      expect(await subscriptionCount(buyer)).toBe(0);
      expect(await kit.credit(buyer)).toBe(50000);
    });

    it("refuses when the price has changed since the buyer looked", async () => {
      const buyer = await funded(200000);
      await expect(buy(buyer, bundle, 90000)).rejects.toMatchObject({ code: "DC409" });
      expect(await kit.credit(buyer)).toBe(200000);
    });

    it("spends the credit once and posts a balanced sale to the ledger", async () => {
      const buyer = await funded(150000);
      const id = await buy(buyer, bundle, 100000);
      expect(id).toBeTruthy();
      expect(await kit.credit(buyer)).toBe(50000);
      const books = await kit.buyerBooks(buyer);
      // Credit owed to the buyer fell by the price; sales rose by it.
      expect(books.sales).toBe(-100000);
      expect(books.buyer_credit).toBe(-50000);
      expect(await kit.ledgerCheck()).toEqual([]);
    });

    it("returns the same subscription when the same request is sent twice", async () => {
      const buyer = await funded(300000);
      const request = randomUUID();
      const first = await buy(buyer, editorOnly, 40000, request);
      const second = await buy(buyer, editorOnly, 40000, request);
      expect(second).toBe(first);
      expect(await subscriptionCount(buyer)).toBe(1);
      expect(await kit.credit(buyer)).toBe(260000);
    });

    it("does not let two simultaneous purchases spend the same credit", async () => {
      const buyer = await funded(100000);
      const results = await Promise.allSettled([
        buy(buyer, bundle, 100000),
        buy(buyer, bundle, 100000),
        buy(buyer, editorOnly, 40000),
      ]);
      expect(results.filter((r) => r.status === "fulfilled").length).toBeLessThanOrEqual(2);
      expect(await kit.credit(buyer)).toBeGreaterThanOrEqual(0);
      expect(await kit.ledgerCheck()).toEqual([]);
    });

    it("blocks a second copy of a plan the buyer still has", async () => {
      const buyer = await funded(500000);
      await buy(buyer, bundle, 100000);
      await expect(buy(buyer, bundle, 100000)).rejects.toMatchObject({ code: "DC409" });
      expect(await subscriptionCount(buyer)).toBe(1);
    });

    it("leaves an existing subscription as bought when the plan changes later", async () => {
      const buyer = await funded(100000);
      const sub = await buy(buyer, bundle, 100000);
      await kit.call(admin(), "admin_save_plan", "bundle", "Plan bundle", "", 999000, 30, true,
        JSON.stringify([{ code: "assistant", quota: 1 }]), bundle);
      const row = await kit.row(
        "select s.price_kes_cents::int as price, (select sum(message_quota)::int from public.subscription_services where subscription_id = s.id) as quota from public.subscriptions s where s.id = $1",
        [sub],
      );
      expect(row).toEqual({ price: 100000, quota: 150 });
      // Put the plan back for the later tests.
      await kit.call(admin(), "admin_save_plan", "bundle", "Plan bundle", "", 100000, 30, true,
        JSON.stringify([{ code: "assistant", quota: 50 }, { code: "editor", quota: 50 }, { code: "design", quota: 50 }]), bundle);
    });

    it("never lets a subscription's terms or the ledger be rewritten", async () => {
      const buyer = await funded(100000);
      const sub = await buy(buyer, bundle, 100000);
      await expect(
        kit.db.pool.query("update public.subscriptions set price_kes_cents = 1 where id = $1", [sub]),
      ).rejects.toMatchObject({ code: "23001" });
      await expect(
        kit.db.pool.query("delete from public.subscriptions where id = $1", [sub]),
      ).rejects.toMatchObject({ code: "23001" });
    });
  });

  describe("private chats", () => {
    it("lets only entitled buyers start a chat", async () => {
      const buyer = await funded(40000);
      await expect(kit.call(buyer, "start_ai_conversation", "editor")).rejects.toMatchObject({ code: "DC403" });
      await buy(buyer, editorOnly, 40000);
      expect(await converse(buyer, "editor")).toBeTruthy();
      // The plan covers the editor only.
      await expect(kit.call(buyer, "start_ai_conversation", "assistant")).rejects.toMatchObject({ code: "DC403" });
    });

    it("counts a message when it starts, returns it when the service fails", async () => {
      const buyer = await funded(40000);
      await buy(buyer, editorOnly, 40000); // 3 messages
      const chat = await converse(buyer, "editor");
      for (let i = 0; i < 3; i += 1) {
        const usage = await begin(buyer, chat);
        await kit.call(buyer, "fail_ai_message", usage.usage_id);
      }
      // Three failures used nothing, so all three messages remain.
      const left = await kit.run(buyer, "select remaining from public.buyer_ai_services() where code = 'editor'");
      expect(left[0]!.remaining).toBe(3);
    });

    it("stops at the quota and does not overdraw it", async () => {
      const buyer = await funded(40000);
      await buy(buyer, editorOnly, 40000); // 3 messages
      const chat = await converse(buyer, "editor");
      for (let i = 0; i < 3; i += 1) {
        const usage = await begin(buyer, chat, `Question ${i}`);
        await finish(buyer, usage.usage_id);
      }
      await expect(begin(buyer, chat)).rejects.toMatchObject({ code: "DC409" });
      const used = await kit.row("select count(*)::int as n from public.ai_usage where buyer_id = $1 and status = 'done'", [buyer]);
      expect(used.n).toBe(3);
    });

    it("holds the quota under simultaneous sends", async () => {
      const buyer = await funded(40000);
      await buy(buyer, editorOnly, 40000);
      const chats = await Promise.all([converse(buyer, "editor"), converse(buyer, "editor"), converse(buyer, "editor")]);
      const results = await Promise.allSettled(chats.map((c) => begin(buyer, c)));
      // One message may be in flight at a time, so the rest are refused.
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    });

    it("refuses a second message while one is still being answered", async () => {
      const buyer = await funded(100000);
      await buy(buyer, bundle, 100000);
      const chat = await converse(buyer, "assistant");
      await begin(buyer, chat);
      await expect(begin(buyer, chat)).rejects.toMatchObject({ code: "DC409" });
    });

    it("limits how fast messages can be sent", async () => {
      const buyer = await funded(100000);
      await buy(buyer, bundle, 100000);
      const chat = await converse(buyer, "assistant");
      for (let i = 0; i < 6; i += 1) {
        const usage = await begin(buyer, chat);
        await finish(buyer, usage.usage_id);
      }
      await expect(begin(buyer, chat)).rejects.toMatchObject({ code: "DC429" });
    });

    it("rejects empty and oversized messages", async () => {
      const buyer = await funded(100000);
      await buy(buyer, bundle, 100000);
      const chat = await converse(buyer, "assistant");
      await expect(begin(buyer, chat, "   ")).rejects.toMatchObject({ code: "DC422" });
      await expect(begin(buyer, chat, "x".repeat(8001))).rejects.toMatchObject({ code: "DC422" });
    });

    it("keeps one buyer's chats away from every other account", async () => {
      const owner = await funded(100000);
      await buy(owner, bundle, 100000);
      const chat = await converse(owner, "assistant");
      const usage = await begin(owner, chat, "A private question");
      await finish(owner, usage.usage_id, "A private answer");

      const other = await funded(100000);
      await buy(other, bundle, 100000);
      await expect(kit.run(other, "select * from public.buyer_ai_messages($1)", [chat])).rejects.toMatchObject({ code: "DC404" });
      await expect(begin(other, chat)).rejects.toMatchObject({ code: "DC404" });
      await expect(finish(other, usage.usage_id)).rejects.toMatchObject({ code: "DC404" });
      await expect(kit.call(other, "delete_ai_conversation", chat)).rejects.toMatchObject({ code: "DC404" });
      expect(await kit.run(other, "select * from public.buyer_ai_conversations('assistant')")).toEqual([]);

      // Nobody, the administrator included, can read the tables directly.
      for (const who of [other, admin()]) {
        await expect(kit.db.asUser(who, (c) => c.query("select * from public.ai_messages"))).rejects.toMatchObject({ code: "42501" });
        await expect(kit.db.asUser(who, (c) => c.query("select * from public.ai_conversations"))).rejects.toMatchObject({ code: "42501" });
      }
      const mine = await kit.run(owner, "select role, content from public.buyer_ai_messages($1)", [chat]);
      expect(mine).toEqual([
        { role: "user", content: "A private question" },
        { role: "assistant", content: "A private answer" },
      ]);
    });

    it("lets a buyer delete a chat at once", async () => {
      const buyer = await funded(100000);
      await buy(buyer, bundle, 100000);
      const chat = await converse(buyer, "assistant");
      const usage = await begin(buyer, chat);
      await finish(buyer, usage.usage_id);
      await kit.call(buyer, "delete_ai_conversation", chat);
      expect(await kit.rows("select 1 from public.ai_messages where conversation_id = $1", [chat])).toEqual([]);
      // What was used stays used.
      const left = await kit.run(buyer, "select remaining from public.buyer_ai_services() where code = 'assistant'");
      expect(left[0]!.remaining).toBe(49);
    });
  });

  describe("24-hour deletion", () => {
    it("hides a message the moment it expires and deletes it on the next run", async () => {
      const buyer = await funded(100000);
      await buy(buyer, bundle, 100000);
      const chat = await converse(buyer, "assistant");
      const usage = await begin(buyer, chat, "Delete me");
      await finish(buyer, usage.usage_id);

      await kit.db.pool.query(
        "update public.ai_messages set expires_at = now() - interval '1 second' where conversation_id = $1",
        [chat],
      );
      // Not shown even before the scheduled job has run.
      expect(await kit.run(buyer, "select * from public.buyer_ai_messages($1)", [chat])).toEqual([]);

      await kit.db.pool.query("update public.ai_conversations set last_message_at = now() - interval '25 hours' where id = $1", [chat]);
      const result = (await kit.service("purge_expired_ai_chats")) as { messages: number; conversations: number };
      expect(result.messages).toBeGreaterThanOrEqual(2);
      expect(result.conversations).toBeGreaterThanOrEqual(1);
      expect(await kit.rows("select 1 from public.ai_messages where conversation_id = $1", [chat])).toEqual([]);
      expect(await kit.rows("select 1 from public.ai_conversations where id = $1", [chat])).toEqual([]);
      // The count of messages used survives; the words do not.
      const left = await kit.run(buyer, "select remaining from public.buyer_ai_services() where code = 'assistant'");
      expect(left[0]!.remaining).toBe(49);
    });

    it("gives a message exactly 24 hours", async () => {
      const buyer = await funded(100000);
      await buy(buyer, bundle, 100000);
      const chat = await converse(buyer, "assistant");
      await begin(buyer, chat);
      const row = await kit.row(
        "select extract(epoch from (expires_at - created_at))::int as seconds from public.ai_messages where conversation_id = $1",
        [chat],
      );
      expect(row.seconds).toBe(86400);
    });

    it("frees a message that the provider never answered", async () => {
      const buyer = await funded(100000);
      await buy(buyer, bundle, 100000);
      const chat = await converse(buyer, "assistant");
      const usage = await begin(buyer, chat);
      await kit.db.pool.query("update public.ai_usage set created_at = now() - interval '11 minutes' where id = $1", [usage.usage_id]);
      const result = (await kit.service("purge_expired_ai_chats")) as { stale: number };
      expect(result.stale).toBeGreaterThanOrEqual(1);
      const left = await kit.run(buyer, "select remaining from public.buyer_ai_services() where code = 'assistant'");
      expect(left[0]!.remaining).toBe(50);
    });

    it("can be run only by the scheduler", async () => {
      const buyer = await kit.fx.buyer();
      await expect(kit.call(buyer, "purge_expired_ai_chats")).rejects.toMatchObject({ code: "42501" });
    });
  });

  describe("administrator controls", () => {
    it("grants a free subscription only with a reason, and records no sale", async () => {
      const buyer = await kit.fx.buyer();
      await expect(kit.call(admin(), "admin_grant_subscription", buyer, editorOnly, "  ")).rejects.toMatchObject({ code: "DC422" });
      const before = await kit.row("select count(*)::int as n from public.ledger_journal");
      const sub = (await kit.call(admin(), "admin_grant_subscription", buyer, editorOnly, "Trial for a new customer", 7)) as string;
      const row = await kit.row("select source, price_kes_cents::int as price, granted_by from public.subscriptions where id = $1", [sub]);
      expect(row).toEqual({ source: "admin_grant", price: 0, granted_by: admin() });
      expect((await kit.row("select count(*)::int as n from public.ledger_journal")).n).toBe(before.n);
      expect(await converse(buyer, "editor")).toBeTruthy();
    });

    it("cancels a subscription, stops access, and keeps the record", async () => {
      const buyer = await funded(100000);
      const sub = await buy(buyer, bundle, 100000);
      const chat = await converse(buyer, "assistant");
      await expect(kit.call(admin(), "admin_cancel_subscription", sub, "")).rejects.toMatchObject({ code: "DC422" });
      await kit.call(admin(), "admin_cancel_subscription", sub, "Chargeback review");
      await expect(begin(buyer, chat)).rejects.toMatchObject({ code: "DC409" });
      await expect(kit.call(buyer, "start_ai_conversation", "assistant")).rejects.toMatchObject({ code: "DC403" });
      await expect(kit.call(admin(), "admin_cancel_subscription", sub, "Again")).rejects.toMatchObject({ code: "DC409" });
      const row = await kit.row("select cancelled_reason from public.subscriptions where id = $1", [sub]);
      expect(row.cancelled_reason).toBe("Chargeback review");
      const audit = await kit.rows("select 1 from public.audit_logs where action = 'subscriptions.cancel' and entity_id = $1", [sub]);
      expect(audit).toHaveLength(1);
    });

    it("audits plan and service changes", async () => {
      const rows = await kit.rows("select distinct action from public.audit_logs where entity_type in ('subscription_plans', 'ai_services')");
      const actions = rows.map((r) => r.action as string);
      expect(actions).toEqual(expect.arrayContaining(["subscription_plans.insert", "subscription_plans.services_set", "ai_services.update"]));
    });

    it("reports real numbers without reading any chat", async () => {
      const [summary] = await kit.run(admin(), "select * from public.admin_subscription_summary()");
      expect(Number(summary!.sold_30d)).toBeGreaterThan(0);
      expect(Number(summary!.revenue_30d_kes_cents)).toBeGreaterThan(0);
      const list = await kit.run(admin(), "select * from public.admin_subscriptions(500)");
      expect(Object.keys(list[0]!)).not.toContain("content");
    });

    it("keeps the books balanced after everything above", async () => {
      expect(await kit.ledgerCheck()).toEqual([]);
    });
  });
});
