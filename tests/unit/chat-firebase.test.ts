import { beforeEach, describe, expect, it } from "vitest";

import * as chat from "@/features/orders-firebase/chat";
import * as r from "@/features/orders-firebase/reports";
import type { ObjectStore } from "@/lib/object-store";
import { MemoryStore } from "@/lib/store/memory";

const T0 = new Date("2026-12-26T10:00:00Z");
let clock = T0;
let store: MemoryStore;
let files: Map<string, Buffer>;
let deps: chat.ChatDeps;
const O = "o1";
const minutes = (m: number) => { clock = new Date(clock.getTime() + m * 60_000); };
const pdf = (tag: string) => Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog /T (${tag}) >>\nendobj\ntrailer\n<< >>\n%%EOF\n`);
const put = (fn: (tx: Parameters<Parameters<MemoryStore["transaction"]>[0]>[0]) => void) => store.transaction(async (tx) => fn(tx));
const send = (userId: string, body: string | null, uploadId: string | null = null) => chat.sendChatMessage(deps, { userId, orderId: O, body, uploadId });

function objects(): ObjectStore {
  return {
    createUploadUrl: async (p) => `https://upload.test/${p}`,
    claimUpload: async (from, to) => { const b = files.get(from) ?? null; if (b) { files.set(to, b); files.delete(from); } return b; },
    removeFile: async (p) => void files.delete(p),
    createDownloadUrl: async (p) => `https://download.test/${p}`,
  };
}
async function attach(userId: string, name: string, bytes: Buffer, scan: "clean" | "pending" = "clean") {
  const t = await chat.registerChatUpload(deps, { userId, orderId: O, filename: name, sizeBytes: bytes.length });
  files.set(`incoming/${userId}/${t.uploadId}`, bytes);
  const outcome = await chat.completeChatUpload(deps, userId, t.uploadId, async () => scan);
  return { id: t.uploadId, outcome };
}

beforeEach(async () => {
  clock = T0; files = new Map(); store = new MemoryStore();
  deps = { store, objects: objects(), now: () => clock };
  await put((tx) => {
    tx.create("users/b1", { role: "buyer", status: "active", fullName: "Amina Buyer" });
    tx.create("users/s1", { role: "seller", status: "active", fullName: "Sam Checker" });
    tx.create("sellers/s1", { status: "active" });
    tx.create("sellers/s2", { status: "active" });
    tx.create("users/a1", { role: "admin", status: "active" });
    tx.create(`orders/${O}`, { buyerId: "b1", status: "assigned", orderNumber: 7, assignedSellerId: "s1" });
    tx.create("assignments/a1", { orderId: O, sellerId: "s1", releasedAt: null, createdAt: "2026-12-26T09:00:00.000Z" });
  });
});

describe("who may talk", () => {
  it("seats the buyer and the checker, and nobody else", async () => {
    expect(await chat.chatState(store, "b1", O)).toEqual({ seat: "buyer", can_write: true, order_number: 7 });
    expect(await chat.chatState(store, "s1", O)).toEqual({ seat: "seller", can_write: true, order_number: 7 });
    expect(await chat.chatState(store, "s2", O)).toBeNull();
    expect(await chat.chatState(store, "b2", O)).toBeNull();
    await expect(send("s2", "hello there")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await chat.chatMessagesFor(store, "s2", O)).toEqual([]);
  });
  it("is read-only once the work is released, and after completion unless a report claim is open", async () => {
    await put((tx) => tx.update(`orders/${O}`, { status: "completed" }));
    expect((await chat.chatState(store, "b1", O))!.can_write).toBe(false);
    await expect(send("b1", "hello there")).rejects.toMatchObject({ code: "CONFLICT" });
    await put((tx) => tx.create("claims/c1", { orderId: O, category: "quality", status: "open", severity: "standard" }));
    expect((await chat.chatState(store, "b1", O))!.can_write).toBe(true);
    await put((tx) => tx.update("assignments/a1", { releasedAt: "2026-12-26T09:30:00.000Z" }));
    expect((await chat.chatState(store, "b1", O))!.can_write).toBe(false);
  });
  it("stops a suspended checker writing, and shows a replaced checker only their own turn", async () => {
    await put((tx) => tx.update("sellers/s1", { status: "suspended" }));
    expect((await chat.chatState(store, "s1", O))!.can_write).toBe(false);
    await put((tx) => {
      tx.update("sellers/s1", { status: "active" });
      tx.update("assignments/a1", { releasedAt: "2026-12-26T09:30:00.000Z" });
      tx.create("assignments/a2", { orderId: O, sellerId: "s2", releasedAt: null, createdAt: "2026-12-26T09:40:00.000Z" });
      tx.update(`orders/${O}`, { assignedSellerId: "s2" });
    });
    expect((await chat.chatState(store, "s2", O))!.can_write).toBe(true);
    expect((await chat.chatState(store, "b1", O))!.can_write).toBe(true);
    await expect(send("s1", "hello there")).rejects.toMatchObject({ code: "CONFLICT" });
    await send("s2", "Hello, I have your file");
    expect((await chat.chatMessagesFor(store, "b1", O)).map((m) => m.body)).toEqual(["Hello, I have your file"]);
  });
});

describe("messages", () => {
  it("delivers a message to the other side, labelled without names, with one notice per ten minutes", async () => {
    expect(await send("b1", "Hello, is my file being checked?")).toEqual({ outcome: "sent" });
    await send("b1", "Thank you");
    await send("s1", "Yes, it is in progress");
    const buyerView = await chat.chatMessagesFor(store, "b1", O);
    expect(buyerView.map((m) => [m.sender, m.body])).toEqual([["me", "Hello, is my file being checked?"], ["me", "Thank you"], ["checker", "Yes, it is in progress"]]);
    expect((await chat.chatMessagesFor(store, "s1", O)).map((m) => m.sender)).toEqual(["buyer", "buyer", "me"]);
    expect(JSON.stringify(buyerView)).not.toMatch(/Sam|Amina|"s1"|"b1"|senderId/);
    const notices = await store.query({ collection: "notifications", where: [["kind", "chat.message"]] });
    expect(notices.map((n) => n.data.userId).sort()).toEqual(["b1", "s1"]);
    minutes(11);
    await send("b1", "Any news?");
    expect((await store.query({ collection: "notifications", where: [["kind", "chat.message"]] })).length).toBe(3);
  });
  it("blocks contact details, keeps the attempt for the administrator, and alerts after three in a day", async () => {
    const out = await send("b1", "call me on 0712 345 678");
    expect(out).toMatchObject({ outcome: "blocked", reason: expect.stringContaining("phone number") });
    expect(await chat.chatMessagesFor(store, "s1", O)).toEqual([]);
    await send("b1", "my email is a@b.com");
    expect((await store.query({ collection: "notifications", where: [["kind", "chat.blocked"]] })).length).toBe(0);
    await send("b1", "see https://example.test");
    expect((await store.query({ collection: "notifications", where: [["kind", "chat.blocked"]] })).length).toBe(1);
    const flagged = await chat.adminFlaggedChats(store, clock);
    expect(flagged).toEqual([expect.objectContaining({ order_id: O, order_number: 7, blocked_count: 3 })]);
    expect((await chat.adminChat(deps, "a1", O)).filter((m) => m.blocked_reason).length).toBe(3);
  });
  it("flags, but delivers, a message that mentions paying outside the platform", async () => {
    expect(await send("b1", "I can pay you via mpesa directly")).toEqual({ outcome: "sent" });
    expect((await chat.adminFlaggedChats(store, clock))[0]).toMatchObject({ flagged_count: 1, blocked_count: 0 });
  });
  it("validates length, emptiness and rate", async () => {
    await expect(send("b1", "   ")).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(send("b1", "x".repeat(2001))).rejects.toMatchObject({ code: "VALIDATION" });
    for (let i = 0; i < 20; i++) await send("b1", `message ${i}`);
    await expect(send("b1", "one more")).rejects.toMatchObject({ code: "RATE_LIMITED" });
    minutes(11);
    expect(await send("b1", "ok again")).toEqual({ outcome: "sent" });
  });
});

describe("attachments", () => {
  it("sends a clean file with a message, readable by the other side", async () => {
    const a = await attach("b1", "notes.pdf", pdf("n"));
    expect(a.outcome).toEqual({ accepted: true, scanStatus: "clean" });
    await send("b1", "Here are my notes", a.id);
    const view = await chat.chatMessagesFor(store, "s1", O);
    expect(view[0]).toMatchObject({ attachment_id: a.id, attachment_ready: true, attachment_mime: "application/pdf" });
    expect(await chat.chatAttachment(store, "s1", a.id)).toMatchObject({ original_filename: "notes.pdf" });
    expect(await chat.chatAttachment(store, "s2", a.id)).toBeNull();
    await expect(send("b1", "again", a.id)).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("shows an unscanned file only to its sender until it is clean", async () => {
    const a = await attach("b1", "notes.pdf", pdf("n"), "pending");
    await send("b1", null, a.id);
    expect((await chat.chatMessagesFor(store, "s1", O))[0]!.attachment_ready).toBe(false);
    expect((await chat.chatMessagesFor(store, "b1", O))[0]!.attachment_ready).toBe(true);
    expect(await chat.chatAttachment(store, "s1", a.id)).toBeNull();
    expect((await r.adminPendingScans(store)).map((x) => [x.kind, x.item_id])).toEqual([["chat", a.id]]);
    expect(await r.adminScanFile(deps, "a1", "chat", a.id)).toMatchObject({ original_filename: "notes.pdf" });
    await chat.adminRecordChatScan(deps, { adminId: "a1", uploadId: a.id, clean: true, note: "Scanned locally" });
    expect(await chat.chatAttachment(store, "s1", a.id)).toBeTruthy();
    expect(await r.adminPendingScans(store)).toEqual([]);
  });
  it("hides an infected file from everyone", async () => {
    const a = await attach("b1", "notes.pdf", pdf("n"), "pending");
    await send("b1", "Here", a.id);
    await chat.adminRecordChatScan(deps, { adminId: "a1", uploadId: a.id, clean: false, note: "Virus found" });
    expect(await chat.chatAttachment(store, "b1", a.id)).toBeNull();
    expect((await chat.chatMessagesFor(store, "b1", O))[0]!.attachment_ready).toBe(false);
    await expect(chat.adminRecordChatScan(deps, { adminId: "a1", uploadId: a.id, clean: true, note: "Scanned again" })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("refuses wrong types, a file for someone else's conversation, a bad body, and too many", async () => {
    await expect(chat.registerChatUpload(deps, { userId: "b1", orderId: O, filename: "run.exe", sizeBytes: 5 })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(chat.registerChatUpload(deps, { userId: "s2", orderId: O, filename: "a.pdf", sizeBytes: 5 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const bad = await attach("b1", "fake.pdf", Buffer.from("not a pdf"));
    expect(bad.outcome.accepted).toBe(false);
    await expect(send("b1", "x", bad.id)).rejects.toMatchObject({ code: "CONFLICT" });
    const mine = await attach("b1", "n.pdf", pdf("1"));
    await expect(send("s1", "stolen", mine.id)).rejects.toMatchObject({ code: "CONFLICT" });
    for (let i = 3; i <= 10; i++) await attach("b1", "n.pdf", pdf(String(i)));
    await expect(chat.registerChatUpload(deps, { userId: "b1", orderId: O, filename: "n.pdf", sizeBytes: 5 })).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });
});

describe("administrator", () => {
  it("records reading a conversation once an hour", async () => {
    await send("b1", "Hello there");
    await chat.adminChat(deps, "a1", O);
    await chat.adminChat(deps, "a1", O);
    expect((await store.query({ collection: "auditLogs", where: [["action", "chat.inspected"]] })).length).toBe(1);
    minutes(61);
    await chat.adminChat(deps, "a1", O);
    expect((await store.query({ collection: "auditLogs", where: [["action", "chat.inspected"]] })).length).toBe(2);
  });
  it("ignores conversations flagged more than a week ago", async () => {
    await send("b1", "call 0712345678");
    clock = new Date(clock.getTime() + 8 * 86_400_000);
    expect(await chat.adminFlaggedChats(store, clock)).toEqual([]);
  });
});
