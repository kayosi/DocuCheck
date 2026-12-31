import { beforeEach, describe, expect, it } from "vitest";

import * as hw from "@/features/homework-firebase/core";
import * as sp from "@/features/support-firebase/core";
import type { ObjectStore } from "@/lib/object-store";
import { MemoryStore } from "@/lib/store/memory";

const T0 = new Date("2026-12-26T10:00:00Z");
let clock = T0;
let store: MemoryStore;
let files: Map<string, Buffer>;
let deps: hw.HomeworkDeps;
const minutes = (m: number) => { clock = new Date(clock.getTime() + m * 60_000); };
const days = (d: number) => minutes(d * 1440);
const put = (fn: (tx: Parameters<Parameters<MemoryStore["transaction"]>[0]>[0]) => void) => store.transaction(async (tx) => fn(tx));
const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< >>\n%%EOF\n");
const later = (h: number) => new Date(clock.getTime() + h * 3_600_000).toISOString();
const B = { id: "b1", side: "buyer" as const };
const A = { id: "a1", side: "admin" as const };
const VB = { id: "b1", role: "buyer" as const };
const VA = { id: "a1", role: "admin" as const };
let n = 0;
const create = (over: Partial<Parameters<typeof hw.createHomework>[1]> = {}) =>
  hw.createHomework(deps, { buyerId: "b1", requestId: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, uploadId: null, notes: "Solve problems 1 to 5", dueAt: later(48), offerCents: null, currency: "KES", ...over });
const objects = (): ObjectStore => ({
  createUploadUrl: async (p) => `https://upload.test/${p}`,
  claimUpload: async (from, to) => { const b = files.get(from) ?? null; if (b) { files.set(to, b); files.delete(from); } return b; },
  removeFile: async (p) => void files.delete(p),
  createDownloadUrl: async (p) => `https://download.test/${p}`,
});

beforeEach(async () => {
  clock = T0; files = new Map(); store = new MemoryStore(); n = 0;
  deps = { store, objects: objects(), now: () => clock };
  await put((tx) => {
    tx.create("users/b1", { role: "buyer", status: "active", fullName: "Amina Buyer" });
    tx.create("users/b2", { role: "buyer", status: "active", fullName: "Ben Buyer" });
    tx.create("users/a1", { role: "admin", status: "active", fullName: "Admin" });
  });
});

describe("homework: sending a request", () => {
  it("needs a file or notes, a sensible deadline and currency; sends once per form", async () => {
    await expect(create({ notes: "  " })).rejects.toThrow(/Add a file or write/);
    await expect(create({ dueAt: later(0.2) })).rejects.toThrow(/at least an hour/);
    await expect(create({ currency: "EUR" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(create({ offerCents: 5 })).rejects.toMatchObject({ code: "VALIDATION" });
    const form = "00000000-0000-4000-8000-0000000000aa";
    const [a, b] = await Promise.all([create({ requestId: form }), create({ requestId: form })]);
    expect(a).toBe(b);
    expect(await store.query({ collection: "homeworkRequests" })).toHaveLength(1);
    expect((await store.query({ collection: "notifications", where: [["kind", "homework.new_request"]] })).length).toBe(1);
  });
  it("records a first offer, and limits requests in progress and per day", async () => {
    const id = await create({ offerCents: 15000 });
    expect((await hw.homeworkThread(store, VB, id)).map((m) => [m.kind, m.amount_cents])).toEqual([["offer", 15000]]);
    for (let i = 0; i < 9; i++) await create();
    await expect(create()).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });
  it("attaches a checked file and refuses someone else's or an unfinished one", async () => {
    const t = await hw.registerHomeworkUpload(deps, { userId: "b1", filename: "task.pdf", sizeBytes: pdf.length });
    await expect(create({ uploadId: t.uploadId })).rejects.toThrow(/not ready/);
    files.set(`incoming/b1/${t.uploadId}`, pdf);
    expect(await hw.completeHomeworkUpload(deps, "b1", t.uploadId, async () => "clean")).toEqual({ accepted: true, scanStatus: "clean" });
    await expect(hw.completeHomeworkUpload(deps, "b2", t.uploadId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(create({ uploadId: t.uploadId, buyerId: "b2" })).rejects.toThrow(/not ready/);
    const id = await create({ notes: "", uploadId: t.uploadId });
    expect(await hw.adminHomeworkFile(store, id)).toMatchObject({ original_filename: "task.pdf", scan_status: "clean" });
    expect((await hw.homeworkRequest(store, VB, id))).toMatchObject({ has_file: true, file_name: "task.pdf" });
    await expect(create({ notes: "", uploadId: t.uploadId })).rejects.toThrow(/not ready/);
  });
  it("rejects a wrong file type and an oversized file", async () => {
    await expect(hw.registerHomeworkUpload(deps, { userId: "b1", filename: "run.exe", sizeBytes: 100 })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(hw.registerHomeworkUpload(deps, { userId: "b1", filename: "a.pdf", sizeBytes: 26 * 1024 * 1024 })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(hw.registerHomeworkUpload(deps, { userId: "a1", filename: "a.pdf", sizeBytes: 100 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const t = await hw.registerHomeworkUpload(deps, { userId: "b1", filename: "a.pdf", sizeBytes: 12 });
    files.set(`incoming/b1/${t.uploadId}`, Buffer.from("not a pdf at all"));
    expect(await hw.completeHomeworkUpload(deps, "b1", t.uploadId, async () => "clean")).toMatchObject({ accepted: false });
  });
});

describe("homework: privacy", () => {
  it("shows a request and its chat only to its buyer and administrators", async () => {
    const id = await create();
    expect(await hw.homeworkRequest(store, { id: "b2", role: "buyer" }, id)).toBeNull();
    expect(await hw.homeworkRequest(store, { id: "a1", role: "admin" }, id)).toMatchObject({ buyer_name: "Amina Buyer" });
    await expect(hw.homeworkThread(store, { id: "b2", role: "buyer" }, id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(hw.sendMessage(deps, { id, actor: { id: "b2", side: "buyer" }, body: "hi" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await hw.buyerHomeworkList(store, "b2")).toEqual([]);
    expect((await hw.buyerHomeworkList(store, "b1"))).toHaveLength(1);
  });
});

describe("homework: price, payment and closing", () => {
  it("runs the whole negotiation, once each way, and pays with a unique transaction id", async () => {
    const id = await create();
    await expect(hw.acceptPrice(deps, { id, actor: A })).rejects.toThrow(/no price to accept/);
    await hw.offerPrice(deps, { id, actor: A, amountCents: 20000 });
    await expect(hw.acceptPrice(deps, { id, actor: A })).rejects.toThrow(/Wait for the other side/);
    await hw.offerPrice(deps, { id, actor: B, amountCents: 15000 });
    await hw.acceptPrice(deps, { id, actor: A });
    expect(await hw.homeworkRequest(store, VB, id)).toMatchObject({ status: "agreed", agreed_cents: 15000, awaiting_reply_from: "buyer" });
    await expect(hw.offerPrice(deps, { id, actor: B, amountCents: 1000 })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(hw.reportPayment(deps, { id, buyerId: "b1", method: "x", reference: "TX 1" })).rejects.toMatchObject({ code: "VALIDATION" });
    await hw.reportPayment(deps, { id, buyerId: "b1", method: "Binance Pay", reference: "TX-1001", note: "Paid" });
    expect((await store.query({ collection: "notifications", where: [["kind", "homework.payment_claimed"]] })).length).toBe(1);
    await expect(hw.confirmPayment(deps, { id, adminId: "a1", method: "Binance Pay", reference: "ab" })).rejects.toMatchObject({ code: "VALIDATION" });
    await hw.confirmPayment(deps, { id, adminId: "a1", method: "Binance Pay", reference: "TX-1001", note: "Thanks" });
    expect(await hw.homeworkRequest(store, VA, id)).toMatchObject({ status: "paid", paid_cents: 15000, paid_reference: "TX-1001", awaiting_reply_from: "buyer" });
    expect((await store.query({ collection: "auditLogs", where: [["action", "homework.payment_confirmed"]] })).length).toBe(1);
    await expect(hw.confirmPayment(deps, { id, adminId: "a1", method: "Binance Pay", reference: "TX-1002" })).rejects.toMatchObject({ code: "CONFLICT" });
    const thread = await hw.homeworkThread(store, VB, id);
    expect(thread.at(-1)).toMatchObject({ kind: "system", from_admin: true });
    expect(thread.map((m) => m.kind)).toEqual(["offer", "offer", "system", "payment", "system"]);
  });
  it("refuses a transaction id already used by another request, in any letter case", async () => {
    const a = await create();
    const b = await create({ buyerId: "b2" });
    for (const [id, buyer] of [[a, "b1"], [b, "b2"]] as const) {
      await hw.offerPrice(deps, { id, actor: { id: buyer, side: "buyer" }, amountCents: 10000 });
      await hw.acceptPrice(deps, { id, actor: A });
    }
    await hw.reportPayment(deps, { id: a, buyerId: "b1", method: "Bank", reference: "REF-9999" });
    await hw.confirmPayment(deps, { id: a, adminId: "a1", method: "Bank", reference: "REF-9999" });
    await expect(hw.reportPayment(deps, { id: b, buyerId: "b2", method: "Bank", reference: "ref-9999" })).rejects.toThrow(/already used/);
    await expect(hw.confirmPayment(deps, { id: b, adminId: "a1", method: "Bank", reference: "ref-9999" })).rejects.toThrow(/already confirmed another request/);
  });
  it("lets either side close an open request, not a paid one, and tells the other side", async () => {
    const id = await create();
    await hw.closeRequest(deps, { id, actor: A, reason: "Out of scope" });
    expect(await hw.homeworkRequest(store, VB, id)).toMatchObject({ status: "closed", closed_reason: "Out of scope" });
    await expect(hw.sendMessage(deps, { id, actor: B, body: "hello" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await store.query({ collection: "notifications", where: [["kind", "homework.reply"]] })).length).toBe(1);
    const second = await create();
    await hw.closeRequest(deps, { id: second, actor: B });
    expect(await hw.homeworkRequest(store, VA, second)).toMatchObject({ status: "closed", closed_reason: "Cancelled by the client", awaiting_reply_from: "admin" });
  });
  it("sends one notice per five minutes, and a message after it is still stored", async () => {
    const id = await create();
    await hw.sendMessage(deps, { id, actor: B, body: "one" });
    await hw.sendMessage(deps, { id, actor: B, body: "two" });
    expect((await store.query({ collection: "notifications", where: [["kind", "homework.message"]] })).length).toBe(1);
    minutes(6);
    await hw.sendMessage(deps, { id, actor: B, body: "three" });
    expect((await store.query({ collection: "notifications", where: [["kind", "homework.message"]] })).length).toBe(2);
    expect((await hw.homeworkThread(store, VB, id)).map((m) => m.body)).toEqual(["one", "two", "three"]);
    await expect(hw.sendMessage(deps, { id, actor: B, body: "  " })).rejects.toMatchObject({ code: "VALIDATION" });
  });
  it("lists for the team with the latest offer, open work first", async () => {
    const a = await create({ offerCents: 9000 });
    const b = await create();
    await hw.closeRequest(deps, { id: b, actor: A });
    const rows = await hw.adminHomeworkList(store);
    expect(rows.map((r) => [r.id, r.latest_offer_cents])).toEqual([[a, 9000], [b, null]]);
    expect((await hw.adminHomeworkList(store, "closed")).map((r) => r.id)).toEqual([b]);
  });
});

describe("homework: clean-up", () => {
  it("removes quiet requests and their files, keeping only the money facts of a paid one", async () => {
    const t = await hw.registerHomeworkUpload(deps, { userId: "b1", filename: "task.pdf", sizeBytes: pdf.length });
    files.set(`incoming/b1/${t.uploadId}`, pdf);
    await hw.completeHomeworkUpload(deps, "b1", t.uploadId, async () => "clean");
    const paid = await create({ notes: "", uploadId: t.uploadId, offerCents: 10000 });
    await hw.acceptPrice(deps, { id: paid, actor: A });
    await hw.reportPayment(deps, { id: paid, buyerId: "b1", method: "Bank", reference: "REF-0001" });
    await hw.confirmPayment(deps, { id: paid, adminId: "a1", method: "Bank", reference: "REF-0001" });
    const open = await create();
    const orphan = await hw.registerHomeworkUpload(deps, { userId: "b1", filename: "x.pdf", sizeBytes: pdf.length });
    files.set(`incoming/b1/${orphan.uploadId}`, pdf);
    expect(await hw.clearExpiredHomework(deps)).toEqual({ cleared: 0, failed: 0 });
    days(31);
    expect(await hw.clearExpiredHomework(deps)).toEqual({ cleared: 3, failed: 0 });
    expect(await store.get(`homeworkRequests/${open}`)).toBeNull();
    expect(await store.get(`homeworkRequests/${paid}`)).toMatchObject({ status: "paid", paidCents: 10000, paidReference: "REF-0001", notes: null });
    expect(await store.query({ collection: "homeworkMessages" })).toEqual([]);
    expect(await store.query({ collection: "homeworkUploads" })).toEqual([]);
    expect(files.size).toBe(0);
    expect(await hw.clearExpiredHomework(deps)).toEqual({ cleared: 0, failed: 0 });
  });
});

const KEY = "a".repeat(64);
const dep = () => ({ store, now: () => clock });
describe("support chat", () => {
  it("starts a conversation from a cookie hash, and keeps one per visitor", async () => {
    await expect(sp.supportSend(dep(), { keyHash: "short", userId: null, name: "Pat", body: "hi" })).rejects.toThrow(/could not be identified/);
    await expect(sp.supportSend(dep(), { keyHash: KEY, userId: null, name: " ", body: "hi" })).rejects.toThrow(/Enter your name/);
    const id = await sp.supportSend(dep(), { keyHash: KEY, userId: null, name: "Pat", body: " Hello " });
    expect(await sp.supportSend(dep(), { keyHash: KEY, userId: "b1", name: "ignored", body: "Again" })).toBe(id);
    const thread = await sp.supportThread(store, KEY);
    expect(thread).toMatchObject({ closed: false, messages: [{ body: "Hello", fromAdmin: false }, { body: "Again" }] });
    expect(await store.get(`supportConversations/${id}`)).toMatchObject({ displayName: "Pat", userId: "b1" });
  });
  it("shows a visitor only their own conversation", async () => {
    await sp.supportSend(dep(), { keyHash: KEY, userId: null, name: "Pat", body: "secret" });
    expect(await sp.supportThread(store, "b".repeat(64))).toEqual({ messages: [], closed: false });
  });
  it("lets the team reply and close, and a new message reopens it", async () => {
    const id = await sp.supportSend(dep(), { keyHash: KEY, userId: null, name: "Pat", body: "Help" });
    expect((await sp.adminConversations(store))[0]).toMatchObject({ id, display_name: "Pat", awaiting_reply: true, status: "open", last_body: "Help", is_account: false });
    await sp.adminReply(dep(), "a1", id, "How can we help?");
    expect((await sp.adminConversations(store))[0]).toMatchObject({ awaiting_reply: false, last_body: "How can we help?" });
    await sp.adminClose(dep(), id);
    expect((await sp.supportThread(store, KEY)).closed).toBe(true);
    await sp.supportSend(dep(), { keyHash: KEY, userId: null, name: "Pat", body: "Thanks" });
    expect((await sp.adminThread(store, id)).map((m) => [m.from_admin, m.body])).toEqual([[false, "Help"], [true, "How can we help?"], [false, "Thanks"]]);
    expect((await sp.supportThread(store, KEY)).closed).toBe(false);
    await expect(sp.adminReply(dep(), "a1", "nope", "x")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(sp.adminReply(dep(), "a1", id, " ")).rejects.toMatchObject({ code: "VALIDATION" });
  });
  it("limits a visitor to 30 messages an hour, and the team is told once per five minutes", async () => {
    for (let i = 0; i < 30; i++) await sp.supportSend(dep(), { keyHash: KEY, userId: null, name: "Pat", body: `m${i}` });
    await expect(sp.supportSend(dep(), { keyHash: KEY, userId: null, name: "Pat", body: "more" })).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect((await store.query({ collection: "notifications", where: [["kind", "support.message"]] })).length).toBe(1);
    minutes(61);
    await sp.supportSend(dep(), { keyHash: KEY, userId: null, name: "Pat", body: "back" });
    expect((await store.query({ collection: "notifications", where: [["kind", "support.message"]] })).length).toBe(2);
  });
  it("limits new conversations when the chat is flooded", async () => {
    for (let i = 0; i < 30; i++) await sp.supportSend(dep(), { keyHash: String(i).padStart(64, "0"), userId: null, name: `V${i}`, body: "hi" });
    await expect(sp.supportSend(dep(), { keyHash: "f".repeat(64), userId: null, name: "Late", body: "hi" })).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });
  it("removes conversations quiet for 90 days with their messages and keys", async () => {
    await sp.supportSend(dep(), { keyHash: KEY, userId: null, name: "Pat", body: "old" });
    days(91);
    await sp.supportSend(dep(), { keyHash: "c".repeat(64), userId: null, name: "Kim", body: "new" });
    expect(await sp.purgeSupportChats(dep())).toBe(1);
    expect(await sp.supportThread(store, KEY)).toEqual({ messages: [], closed: false });
    expect((await sp.supportThread(store, "c".repeat(64))).messages).toHaveLength(1);
    expect(await store.query({ collection: "supportKeys" })).toHaveLength(1);
  });
});
