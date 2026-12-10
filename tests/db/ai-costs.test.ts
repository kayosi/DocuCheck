import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createPaymentKit, type PaymentKit } from "./payments-kit";

// Phase 10: token counts, cost estimates and expiry reminders.

describe("AI cost tracking and expiry reminders", () => {
  let kit: PaymentKit;
  let planId: string;
  beforeAll(async () => {
    kit = await createPaymentKit();
    await kit.call(kit.admin, "admin_save_ai_service", "assistant", "Assistant", "A helper", "anthropic", "test-model", "You help with writing tasks.", true);
    planId = (await kit.call(
      kit.admin, "admin_save_plan", "solo", "Solo", "", 50000, 30, true,
      JSON.stringify([{ code: "assistant", quota: 50 }]),
    )) as string;
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  const subscribed = async () => {
    const buyer = await kit.fx.buyer();
    await kit.grant(buyer, 50000);
    await kit.call(buyer, "buy_subscription", planId, 50000, randomUUID());
    return buyer;
  };
  const exchange = async (buyer: string, args: [number | null, number | null] | null) => {
    const conversation = (await kit.call(buyer, "start_ai_conversation", "assistant")) as string;
    const [started] = await kit.run(buyer, "select * from public.begin_ai_message($1, $2)", [conversation, "Hello"]);
    if (args) await kit.call(buyer, "finish_ai_message", started!.usage_id, "An answer", args[0], args[1]);
    else await kit.call(buyer, "finish_ai_message", started!.usage_id, "An answer");
  };
  const report = async () =>
    (await kit.run(kit.admin, "select * from public.admin_ai_cost_report(30)")).find((r) => r.service_code === "assistant")!;

  it("estimates cost from provider token counts and the administrator's prices", async () => {
    const buyer = await subscribed();
    await exchange(buyer, [1000, 2000]);
    await exchange(buyer, [3000, 4000]);
    await exchange(buyer, null);
    let row = await report();
    expect(Number(row.messages)).toBe(3);
    expect(Number(row.messages_with_tokens)).toBe(2);
    expect(Number(row.input_tokens)).toBe(4000);
    expect(Number(row.output_tokens)).toBe(6000);
    expect(row.estimated_cost_usd).toBeNull();

    await kit.call(kit.admin, "admin_set_ai_service_costs", "assistant", "3", "15");
    row = await report();
    // 4000 * 3 / 1e6 + 6000 * 15 / 1e6 = 0.012 + 0.09
    expect(Number(row.estimated_cost_usd)).toBeCloseTo(0.102, 4);
  });

  it("stores an impossible token count as unknown", async () => {
    const buyer = await subscribed();
    await exchange(buyer, [-5, 10000001]);
    const row = await kit.row(
      "select input_tokens, output_tokens from public.ai_usage where buyer_id = $1", [buyer],
    );
    expect(row.input_tokens).toBeNull();
    expect(row.output_tokens).toBeNull();
  });

  it("refuses bad prices and unknown services, and non-administrators", async () => {
    await expect(kit.call(kit.admin, "admin_set_ai_service_costs", "assistant", "-1", "5")).rejects.toMatchObject({ code: "DC422" });
    await expect(kit.call(kit.admin, "admin_set_ai_service_costs", "nothing", "1", "5")).rejects.toMatchObject({ code: "DC404" });
    const buyer = await kit.fx.buyer();
    await expect(kit.call(buyer, "admin_set_ai_service_costs", "assistant", "1", "5")).rejects.toBeTruthy();
    await expect(kit.run(buyer, "select * from public.admin_ai_cost_report(30)")).rejects.toBeTruthy();
  });

  it("reminds once, only for plans ending within three days", async () => {
    const soon = await subscribed();
    const later = await subscribed();
    await kit.db.pool.query("alter table public.subscriptions disable trigger subscriptions_protect_terms");
    await kit.db.pool.query(
      `update public.subscriptions set ends_at = now() + interval '2 days' where buyer_id = $1`, [soon],
    );
    await kit.db.pool.query("alter table public.subscriptions enable trigger subscriptions_protect_terms");

    const first = Number(await kit.service("send_subscription_expiry_reminders"));
    expect(first).toBeGreaterThanOrEqual(1);
    expect(Number(await kit.service("send_subscription_expiry_reminders"))).toBe(0);
    const note = async (buyer: string) =>
      Number((await kit.row(
        "select count(*) as n from public.notifications where user_id = $1 and channel = 'in_app' and kind = 'account.subscription_expiring'", [buyer],
      )).n);
    expect(await note(soon)).toBe(1);
    expect(await note(later)).toBe(0);
  });

  it("does not remind about a cancelled plan", async () => {
    const buyer = await subscribed();
    const sub = await kit.row("select id from public.subscriptions where buyer_id = $1", [buyer]);
    await kit.call(kit.admin, "admin_cancel_subscription", sub.id, "Cancelled for the test");
    await kit.db.pool.query("alter table public.subscriptions disable trigger subscriptions_protect_terms");
    await kit.db.pool.query("update public.subscriptions set ends_at = now() + interval '1 day' where id = $1", [sub.id]);
    await kit.db.pool.query("alter table public.subscriptions enable trigger subscriptions_protect_terms");
    await kit.service("send_subscription_expiry_reminders");
    const n = Number((await kit.row(
      "select count(*) as n from public.notifications where user_id = $1 and channel = 'in_app' and kind = 'account.subscription_expiring'", [buyer],
    )).n);
    expect(n).toBe(0);
  });
});
