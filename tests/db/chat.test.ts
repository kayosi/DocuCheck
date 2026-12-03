import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDeliveryKit, type DeliveryKit } from "./delivery-kit";

const missing = { code: "DC404" };
const conflict = { code: "DC409" };
const invalid = { code: "DC422" };
const limited = { code: "DC429" };

describe("order chat", () => {
  let kit: DeliveryKit;
  beforeAll(async () => {
    kit = await createDeliveryKit();
  });
  afterAll(async () => {
    await kit?.db.drop();
  });

  const send = (user: string, order: string, body: string | null, upload: string | null = null) =>
    kit.run(user, "select * from public.send_chat_message($1, $2, $3)", [order, body, upload]);
  const read = (user: string, order: string) =>
    kit.run(user, "select * from public.chat_messages_for($1)", [order]);

  it("is closed until a checker holds the order, then open to both and nobody else", async () => {
    const { buyer, order } = await kit.openOrder();
    await expect(send(buyer, order, "Hello there")).rejects.toMatchObject(missing);

    const seller = await kit.checker();
    await kit.book(seller, order);
    expect(await send(buyer, order, "Hello, please check carefully")).toEqual([
      { outcome: "sent", reason: null },
    ]);
    await send(seller, order, "Will do");

    const buyerView = await read(buyer, order);
    expect(buyerView.map((m) => m.sender)).toEqual(["me", "checker"]);
    expect((await read(seller, order)).map((m) => m.sender)).toEqual(["buyer", "me"]);

    const stranger = await kit.fx.buyer("nosy");
    const otherChecker = await kit.checker();
    for (const user of [stranger, otherChecker]) {
      expect(await read(user, order)).toEqual([]);
      await expect(send(user, order, "Let me in")).rejects.toMatchObject(missing);
    }
    expect(await kit.run(stranger, "select * from public.chat_state($1)", [order])).toEqual([]);
  });

  it("blocks contact details and records the attempt for the administrator", async () => {
    const { buyer, order, seller } = await kit.booked();
    for (const text of [
      "write to me at me@example.com",
      "call 0712 345 678",
      "see https://example.com/x",
      "my number is zero seven one two three four five six seven eight",
    ]) {
      const [result] = await send(buyer, order, text);
      expect(result.outcome, text).toBe("blocked");
    }
    expect(await read(seller, order)).toEqual([]);
    const log = await kit.run(kit.admin, "select * from public.admin_chat($1)", [order]);
    expect(log.filter((m) => m.blocked_reason)).toHaveLength(4);
    expect(
      await kit.rows(
        "select 1 from public.notifications where kind = 'chat.blocked' and user_id = $1",
        [kit.admin],
      ),
    ).not.toEqual([]);
    expect(
      await kit.rows("select 1 from public.audit_logs where action = 'chat.inspected'"),
    ).toHaveLength(1);
  });

  it("flags off-platform requests but delivers them", async () => {
    const { buyer, order, seller } = await kit.booked();
    const [result] = await send(buyer, order, "Can we talk on whatsapp instead?");
    expect(result.outcome).toBe("sent");
    expect(await read(seller, order)).toHaveLength(1);
    const flagged = await kit.run(kit.admin, "select * from public.admin_flagged_chats()");
    expect(flagged.some((f) => f.order_id === order && Number(f.flagged_count) === 1)).toBe(true);
  });

  it("rate limits and denies non-admins the inspection functions", async () => {
    const { buyer, order } = await kit.booked();
    for (let i = 0; i < 20; i += 1) await send(buyer, order, `message ${i}`);
    await expect(send(buyer, order, "one more")).rejects.toMatchObject(limited);
    await expect(
      kit.run(buyer, "select * from public.admin_chat($1)", [order]),
    ).rejects.toMatchObject({ code: "DC403" });
  });

  it("goes read-only once the order is complete", async () => {
    const { buyer, order, seller } = await kit.delivered();
    expect(await send(seller, order, "Your reports are ready")).toHaveLength(1);
    await kit.windowPassed(order);
    await kit.process(order);
    await expect(send(buyer, order, "Thanks")).rejects.toMatchObject(conflict);
    expect(await read(buyer, order)).toHaveLength(1);
  });

  it("reopens the conversation while a complaint is open", async () => {
    const { buyer, order } = await kit.delivered();
    await kit.call(buyer, "open_claim", "incorrect_report", "The report shows the wrong document", order);
    expect(await send(buyer, order, "Please look again")).toHaveLength(1);
  });

  it("keeps a new checker out of the earlier checker's conversation", async () => {
    const { buyer, order, seller } = await kit.booked();
    await send(buyer, order, "Private note for the first checker");
    await kit.overdue(order);
    await kit.process(order);
    const next = await kit.checker();
    await kit.book(next, order);
    expect(await read(next, order)).toEqual([]);
    expect(await read(seller, order)).toHaveLength(1);
    await expect(send(seller, order, "Still here?")).rejects.toMatchObject(conflict);
  });

  it("shares attachments only after they pass a scan", async () => {
    const { buyer, order, seller } = await kit.booked();
    const [item] = await kit.run(
      buyer,
      "select * from public.register_chat_upload($1, 'notes.pdf', 'application/pdf', 1000)",
      [order],
    );
    await kit.service("record_chat_inspection", item.upload_id, true, kit.hash(), "pending", `chat/${randomUUID()}`, null);
    await send(buyer, order, null, item.upload_id);

    const sellerSees = await read(seller, order);
    expect(sellerSees[0]).toMatchObject({ attachment_ready: false });
    expect(await kit.run(seller, "select * from public.chat_attachment($1)", [item.upload_id])).toEqual([]);
    expect(await kit.run(buyer, "select * from public.chat_attachment($1)", [item.upload_id])).toHaveLength(1);

    const [pending] = await kit.run(kit.admin, "select * from public.admin_pending_scans()");
    expect(pending).toMatchObject({ kind: "chat", item_id: item.upload_id });
    await kit.call(kit.admin, "admin_record_chat_scan", item.upload_id, true, "Scanned by hand");
    expect((await read(seller, order))[0]).toMatchObject({ attachment_ready: true });
    expect(await kit.run(seller, "select * from public.chat_attachment($1)", [item.upload_id])).toHaveLength(1);

    await expect(send(buyer, order, null, item.upload_id)).rejects.toMatchObject(conflict);
    await expect(
      kit.run(seller, "select * from public.register_chat_upload($1, 'a.exe', 'application/x-msdownload', 10)", [order]),
    ).rejects.toMatchObject(invalid);
  });
});
