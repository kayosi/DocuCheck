import { createHash, randomBytes } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createPaymentKit, type PaymentKit } from "./payments-kit";

// Live chat. A visitor's cookie secret is the only way into their chat, and only
// its hash is stored. Visitors reach the functions through the server only.

const newKey = () => createHash("sha256").update(randomBytes(32)).digest("hex");

describe("support chat", () => {
  let kit: PaymentKit;
  beforeAll(async () => {
    kit = await createPaymentKit();
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  const send = (key: string, body: string, name = "Visitor", user: string | null = null) =>
    kit.service("support_send", key, user, name, body) as Promise<string>;
  type Message = { body: string; from_admin: boolean; status: string };
  /** A visitor's thread, read the way the server reads it (service role). */
  const thread = (key: string) =>
    kit.db.asService(
      async (c) => (await c.query("select * from public.support_thread($1)", [key])).rows as Message[],
    );
  const inbox = () =>
    kit.db.asUserCommit(
      kit.admin,
      async (c) =>
        (await c.query("select * from public.admin_support_conversations()")).rows as {
          id: string;
          awaiting_reply: boolean;
        }[],
    );

  const inboxAs = (user: string) =>
    kit.db.asUserCommit(user, async (c) => c.query("select * from public.admin_support_conversations()"));

  it("lets a visitor start a chat and tells the administrators once", async () => {
    const key = newKey();
    await send(key, "Hello");
    await send(key, "Anyone there?");
    const rows = await kit.rows(
      "select count(*)::int as n from public.notifications where kind = 'support.message' and channel = 'in_app' and user_id = $1",
      [kit.admin],
    );
    expect(rows[0].n).toBe(1);
  });

  it("shows a visitor only their own messages", async () => {
    const a = newKey();
    const b = newKey();
    await send(a, "from A", "Ann");
    await send(b, "from B", "Ben");
    expect((await thread(a)).map((r) => r.body)).toEqual(["from A"]);
    expect(await thread(newKey())).toEqual([]);
  });

  it("rejects an empty or oversize message and a missing name", async () => {
    await expect(send(newKey(), "   ")).rejects.toMatchObject({ code: "DC422" });
    await expect(send(newKey(), "x".repeat(2001))).rejects.toMatchObject({ code: "DC422" });
    await expect(send(newKey(), "Hi", "")).rejects.toMatchObject({ code: "DC422" });
    await expect(send("not-a-hash", "Hi")).rejects.toMatchObject({ code: "DC422" });
  });

  it("limits how fast one visitor can write", async () => {
    const key = newKey();
    for (let i = 0; i < 30; i++) await send(key, `m${i}`);
    await expect(send(key, "one more")).rejects.toMatchObject({ code: "DC429" });
  });

  it("lets an administrator read and reply, and closes then reopens on a new message", async () => {
    const key = newKey();
    const id = await send(key, "I need help", "Cara");
    const list = await inbox();
    expect(list.find((c) => c.id === id)?.awaiting_reply).toBe(true);
    await kit.call(kit.admin, "admin_support_reply", id, "Happy to help");
    const after = await thread(key);
    expect(after.map((m) => m.from_admin)).toEqual([false, true]);
    await kit.call(kit.admin, "admin_support_close", id);
    await send(key, "One more thing");
    expect((await thread(key)).at(-1)?.status).toBe("open");
  });

  it("keeps the inbox away from buyers", async () => {
    const buyer = await kit.fx.buyer();
    await expect(inboxAs(buyer)).rejects.toMatchObject({ code: "DC403" });
    await expect(
      kit.db.asUserCommit(buyer, async (c) => c.query("select * from public.support_thread($1)", [newKey()])),
    ).rejects.toBeTruthy();
  });

  it("does not let the browser edit or read the tables directly", async () => {
    const buyer = await kit.fx.buyer();
    await expect(
      kit.db.asUserCommit(buyer, async (c) => c.query("select * from public.support_messages")),
    ).rejects.toBeTruthy();
  });

  it("deletes chats that have been silent for 90 days", async () => {
    const key = newKey();
    const id = await send(key, "old");
    await kit.db.pool.query(
      "update public.support_conversations set last_message_at = now() - interval '91 days' where id = $1",
      [id],
    );
    expect(Number(await kit.service("purge_support_chats"))).toBeGreaterThanOrEqual(1);
    expect(await thread(key)).toEqual([]);
  });
});
