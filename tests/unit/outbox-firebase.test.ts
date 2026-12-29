import { beforeEach, describe, expect, it } from "vitest";

import { notify, notifyAdmins } from "@/features/orders-firebase/engine";
import * as n from "@/features/orders-firebase/notifications";
import { runOutbox, type Providers } from "@/features/orders-firebase/outbox";
import { MemoryStore } from "@/lib/store/memory";

const T0 = new Date("2026-12-26T10:00:00Z");
let clock = T0;
let store: MemoryStore;
let sent: { channel: string; to?: string; chatId?: string | null; subject?: string; text: string; key?: string }[];
let failWith: string | null;
const deps = () => ({ store, now: () => clock });
const minutes = (m: number) => { clock = new Date(clock.getTime() + m * 60_000); };
const providers = (over: Partial<Providers> = {}): Providers => ({
  email: { apiKey: "k", from: "Hub <no-reply@example.test>", baseUrl: "https://api.resend.com" },
  telegram: { token: "123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ", chatId: "999", baseUrl: "https://api.telegram.org" },
  sendEmail: async (_c, m) => { if (failWith) return { ok: false, error: failWith }; sent.push({ channel: "email", to: m.to, subject: m.subject, text: m.text, key: m.key }); return { ok: true }; },
  sendTelegram: async (_c, m) => { if (failWith) return { ok: false, error: failWith }; sent.push({ channel: "telegram", chatId: m.chatId ?? null, text: m.text }); return { ok: true }; },
  ...over,
});
const put = (fn: (tx: Parameters<Parameters<MemoryStore["transaction"]>[0]>[0]) => void) => store.transaction(async (tx) => fn(tx));
const state = async (id: string) => (await store.query({ collection: "notifications" })).find((x) => x.data.title === id)!.data;

beforeEach(async () => {
  clock = T0; sent = []; failWith = null; store = new MemoryStore();
  await put((tx) => {
    tx.create("users/b1", { role: "buyer", email: "amina@example.test", status: "active" });
    tx.create("users/s1", { role: "seller", email: "sam@example.test", status: "active" });
    tx.create("users/s2", { role: "seller", email: "kim@example.test", status: "active" });
    tx.create("users/a1", { role: "admin", email: "boss@example.test", status: "active" });
    tx.create("users/a2", { role: "admin", email: "deputy@example.test", status: "active" });
    tx.create("sellers/s1", { status: "active", telegramChatId: "4242" });
    tx.create("sellers/s2", { status: "active" });
  });
});

describe("routing", () => {
  it("emails a buyer, messages a linked checker on Telegram, and leaves the rest on the website", async () => {
    await put((tx) => {
      notify(tx, "b1", "order.completed", "B done", "It is complete", "d1", clock.toISOString());
      notify(tx, "b1", "chat.message", "B chat", "Chat is not emailed", "d2", clock.toISOString());
      notify(tx, "s1", "job.completed", "S done", "Added to earnings", "d3", clock.toISOString());
      notify(tx, "s2", "job.completed", "S2 done", "No Telegram linked", "d4", clock.toISOString());
      notify(tx, "s1", "order.completed", "S wrong kind", "x", "d5", clock.toISOString());
    });
    const summary = await runOutbox(deps(), providers());
    expect(summary).toMatchObject({ sent: 2, cancelled: 3 });
    expect(sent).toEqual([
      { channel: "email", to: "amina@example.test", subject: "B done", text: expect.stringContaining("It is complete"), key: expect.any(String) },
      { channel: "telegram", chatId: "4242", text: "S done\n\nAdded to earnings" },
    ]);
    expect((await state("B chat")).dispatch).toBe("cancelled");
  });
  it("alerts every active administrator by email and the admin chat on Telegram, only for serious kinds", async () => {
    await put((tx) => {
      notifyAdmins(tx, "claim.escalated", "Needs a decision", "Open the claim", "c1", clock.toISOString());
      notifyAdmins(tx, "report.scan_needed", "Scan needed", "Open Scans", "c2", clock.toISOString());
    });
    expect((await state("Scan needed")).dispatch).toBe("none");
    await runOutbox(deps(), providers());
    expect(sent.filter((x) => x.channel === "email").map((x) => x.to).sort()).toEqual(["boss@example.test", "deputy@example.test"]);
    expect(sent.filter((x) => x.channel === "telegram")).toEqual([{ channel: "telegram", chatId: null, text: "Needs a decision\n\nOpen the claim" }]);
    expect((await state("Needs a decision")).dispatch).toBe("sent");
    expect(new Set(sent.map((x) => x.key).filter(Boolean)).size).toBe(2);
  });
  it("sends nothing twice", async () => {
    await put((tx) => notify(tx, "b1", "order.completed", "B done", "It is complete", "d1", clock.toISOString()));
    await runOutbox(deps(), providers());
    await runOutbox(deps(), providers());
    expect(sent).toHaveLength(1);
  });
  it("two servers running together send one message", async () => {
    await put((tx) => notify(tx, "b1", "order.completed", "B done", "It is complete", "d1", clock.toISOString()));
    await Promise.all([runOutbox(deps(), providers()), runOutbox(deps(), providers())]);
    expect(sent).toHaveLength(1);
  });
});

describe("providers and failures", () => {
  it("waits, without counting an attempt, for a channel with no provider", async () => {
    await put((tx) => notify(tx, "b1", "order.completed", "B done", "It is complete", "d1", clock.toISOString()));
    const summary = await runOutbox(deps(), providers({ email: null }));
    expect(summary.unconfigured).toEqual(["email"]);
    expect(sent).toHaveLength(0);
    expect(await state("B done")).toMatchObject({ dispatch: "pending", attempts: 0 });
    minutes(6);
    await runOutbox(deps(), providers());
    expect(sent).toHaveLength(1);
  });
  it("does nothing when no provider is configured at all", async () => {
    await put((tx) => notify(tx, "b1", "order.completed", "B done", "x", "d1", clock.toISOString()));
    expect((await runOutbox(deps(), providers({ email: null, telegram: null }))).unconfigured).toEqual(["email", "telegram"]);
    expect(await state("B done")).toMatchObject({ dispatch: "pending", attempts: 0 });
  });
  it("retries with a growing delay, gives up after five, and raises a fault from the third", async () => {
    await put((tx) => notify(tx, "b1", "order.completed", "B done", "It is complete", "d1", clock.toISOString()));
    failWith = "The provider answered HTTP 500";
    await runOutbox(deps(), providers());
    expect(await state("B done")).toMatchObject({ dispatch: "pending", attempts: 1, lastError: failWith });
    await runOutbox(deps(), providers());
    expect((await state("B done")).attempts).toBe(1);
    minutes(2);
    await runOutbox(deps(), providers());
    minutes(5);
    await runOutbox(deps(), providers());
    expect((await state("B done")).attempts).toBe(3);
    expect((await store.query({ collection: "claims", where: [["category", "system_fault"]] })).length).toBe(1);
    minutes(10);
    await runOutbox(deps(), providers());
    minutes(20);
    const last = await runOutbox(deps(), providers());
    expect(last.failed).toBeGreaterThan(0);
    expect(await state("B done")).toMatchObject({ dispatch: "failed", attempts: 5 });
    expect(await n.countFailedNotifications(store)).toBeGreaterThanOrEqual(1);
    minutes(60);
    expect((await runOutbox(deps(), providers())).sent).toBe(0);
  });
  it("recovers when the provider comes back", async () => {
    await put((tx) => notify(tx, "b1", "order.completed", "B done", "It is complete", "d1", clock.toISOString()));
    failWith = "The provider could not be reached";
    await runOutbox(deps(), providers());
    failWith = null;
    minutes(2);
    await runOutbox(deps(), providers());
    expect(sent).toHaveLength(1);
    expect((await state("B done")).dispatch).toBe("sent");
  });
  it("drops news older than a day and messages with nobody to go to", async () => {
    await put((tx) => {
      notify(tx, "b1", "order.completed", "Old", "x", "d1", clock.toISOString());
      notify(tx, "ghost", "order.completed", "Ghost", "x", "d2", clock.toISOString());
    });
    minutes(25 * 60);
    await runOutbox(deps(), providers());
    expect(sent).toHaveLength(0);
    expect((await state("Old")).dispatch).toBe("cancelled");
  });
});

describe("the notification bell", () => {
  it("lists a person's own notices, newest first, and counts unread", async () => {
    await put((tx) => {
      notify(tx, "b1", "order.completed", "First", "x", "d1", "2026-12-26T09:00:00.000Z");
      notify(tx, "b1", "order.cancelled", "Second", "x", "d2", "2026-12-26T09:30:00.000Z");
      notify(tx, "s1", "job.completed", "Not theirs", "x", "d3", "2026-12-26T09:45:00.000Z");
    });
    const rows = await n.listNotifications(store, "b1");
    expect(rows.map((x) => x.title)).toEqual(["Second", "First"]);
    expect(await n.countUnreadNotifications(store, "b1")).toBe(2);
    await n.markNotificationsRead(store, "b1", "2026-12-26T09:10:00.000Z", clock);
    expect(await n.countUnreadNotifications(store, "b1")).toBe(1);
    expect((await n.listNotifications(store, "s1")).map((x) => x.title)).toEqual(["Not theirs"]);
  });
  it("shows administrators the notices addressed to all of them", async () => {
    await put((tx) => notifyAdmins(tx, "claim.escalated", "Decide", "x", "c1", "2026-12-26T09:00:00.000Z"));
    expect((await n.listNotifications(store, "a1")).map((x) => x.title)).toEqual(["Decide"]);
    expect(await n.listNotifications(store, "b1")).toEqual([]);
    await n.markNotificationsRead(store, "a1", "2026-12-26T09:30:00.000Z", clock);
    expect(await n.countUnreadNotifications(store, "a1")).toBe(0);
  });
});
