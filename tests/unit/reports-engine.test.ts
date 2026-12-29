import { beforeEach, describe, expect, it } from "vitest";

import { dueDeadlines } from "@/features/orders-firebase/engine";
import { processReviewEnd } from "@/features/orders-firebase/claims";
import * as r from "@/features/orders-firebase/reports";
import { sweepDeadlines } from "@/features/orders-firebase/sweep";
import type { ObjectStore } from "@/lib/object-store";
import { MemoryStore } from "@/lib/store/memory";

const T0 = new Date("2026-12-26T10:00:00Z");
let clock = T0;
let files: Map<string, Buffer>;
let store: MemoryStore;
let deps: r.ReportDeps;
const S = "s1";
const O = "o1";
const at = (m: number) => new Date(T0.getTime() + m * 60_000).toISOString();
const pdf = (tag: string) => Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog /T (${tag}) >>\nendobj\ntrailer\n<< >>\n%%EOF\n`);
const PNG = (tag: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(tag), Buffer.from("IEND")]);
const order = async (id = O) => (await store.get(`orders/${id}`))!;
const clean = async (): Promise<"clean" | "pending"> => "clean";

function fakeObjects(): ObjectStore {
  return {
    createUploadUrl: async (p) => `https://upload.test/${p}`,
    claimUpload: async (from, to) => {
      const bytes = files.get(from) ?? files.get(to) ?? null;
      if (files.has(from)) { files.set(to, files.get(from)!); files.delete(from); }
      return bytes;
    },
    removeFile: async (p) => void files.delete(p),
    createDownloadUrl: async (p, n) => `https://download.test/${p}/${n}`,
  };
}

/** Uploads one file the way the browser would. */
async function upload(kind: string, filename: string, bytes: Buffer, scan: typeof clean | undefined = clean, sellerId = S, orderId = O) {
  clock = new Date(clock.getTime() + 1000);
  const t = await r.registerReportUpload(deps, { sellerId, orderId, kind, filename, sizeBytes: bytes.length });
  files.set(`incoming/${sellerId}/${t.uploadId}`, bytes);
  const outcome = await r.completeReportUpload(deps, sellerId, t.uploadId, scan);
  return { id: t.uploadId, outcome };
}
async function standard(tag = "a") {
  const a = await upload("ai_report", "ai.pdf", pdf(`ai${tag}`));
  const b = await upload("similarity_report", "sim.pdf", pdf(`sim${tag}`));
  return [a.id, b.id];
}

async function seedOrder(id = O, over = {}) {
  await store.transaction(async (tx) => {
    tx.create(`orders/${id}`, {
      buyerId: "b1", status: "assigned", orderNumber: id === O ? 1 : 2, serviceTypeId: "ai", requiresScreenshot: false, assignedSellerId: S,
      uploadDueAt: at(60), buyerDeadlineAt: at(300), createdAt: at(-10), reportsSubmittedAt: null,
      charge: { priceKesCents: 20000, creditAppliedKesCents: 0, receivedKesCents: 20000, settledAt: at(-5), voidedAt: null, kesPerUsdt: "129" }, accessBasis: "verified_payment", ...over,
    });
    tx.create(`assignments/a-${id}`, { orderId: id, sellerId: S, agreedRateKesCents: 8000, uploadDueAt: at(60), releasedAt: null, releaseReason: null, createdAt: at(-1) });
    tx.create(`documents/d-${id}`, { orderId: id, sha256: `buyerdoc-${id}`, scanStatus: "clean", originalFilename: "essay.pdf", storagePath: `vault/d-${id}`, mimeType: "application/pdf", sizeBytes: 5 });
  });
}

beforeEach(async () => {
  clock = T0;
  files = new Map();
  store = new MemoryStore();
  deps = { store, objects: fakeObjects(), now: () => clock };
  await store.transaction(async (tx) => {
    tx.create(`sellers/${S}`, { status: "active" });
    tx.create("users/b1", { role: "buyer", fullName: "Amina Buyer", status: "active" });
    tx.create(`users/${S}`, { role: "seller", fullName: "Sam Checker", status: "active" });
    tx.create("serviceTypes/ai", { name: "AI and plagiarism", requiredReportKinds: ["ai_report", "similarity_report"], isActive: true });
  });
  await seedOrder();
});

describe("uploading", () => {
  it("accepts a valid PDF and records it as verified", async () => {
    const { id, outcome } = await upload("ai_report", "ai.pdf", pdf("1"));
    expect(outcome).toEqual({ accepted: true, scanStatus: "clean" });
    expect(await store.get(`reportUploads/${id}`)).toMatchObject({ status: "verified", sellerId: S, orderId: O, kind: "ai_report", submittedAt: null });
  });
  it("rejects wrong types, kinds this order does not ask for, and another checker's job", async () => {
    await expect(r.registerReportUpload(deps, { sellerId: S, orderId: O, kind: "ai_report", filename: "ai.png", sizeBytes: 5 })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(r.registerReportUpload(deps, { sellerId: S, orderId: O, kind: "screenshot", filename: "s.png", sizeBytes: 5 })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(r.registerReportUpload(deps, { sellerId: S, orderId: O, kind: "bogus", filename: "a.pdf", sizeBytes: 5 })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(r.registerReportUpload(deps, { sellerId: "other", orderId: O, kind: "ai_report", filename: "a.pdf", sizeBytes: 5 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await store.transaction(async (tx) => tx.create("sellers/other", { status: "active" }));
    await expect(r.registerReportUpload(deps, { sellerId: "other", orderId: O, kind: "ai_report", filename: "a.pdf", sizeBytes: 5 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("refuses after the upload time, and for suspended checkers", async () => {
    clock = new Date(at(61));
    await expect(r.registerReportUpload(deps, { sellerId: S, orderId: O, kind: "ai_report", filename: "a.pdf", sizeBytes: 5 })).rejects.toThrow(/upload time has passed/);
    clock = T0;
    await store.transaction(async (tx) => tx.update(`sellers/${S}`, { status: "suspended" }));
    await expect(r.registerReportUpload(deps, { sellerId: S, orderId: O, kind: "ai_report", filename: "a.pdf", sizeBytes: 5 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("rejects a file whose bytes are not a PDF", async () => {
    const { outcome } = await upload("ai_report", "ai.pdf", Buffer.from("not a pdf at all"));
    expect(outcome.accepted).toBe(false);
  });
});

describe("submitting and delivering", () => {
  it("delivers a complete clean set, versioned, with the review window and notices", async () => {
    await standard();
    expect(await r.submitReports(deps, { sellerId: S, orderId: O, note: "Both attached" })).toBe("delivered");
    expect(await order()).toMatchObject({ status: "delivered", deliveredAt: clock.toISOString(), reviewEndsAt: new Date(clock.getTime() + 1800_000).toISOString(), reportsSubmittedAt: clock.toISOString() });
    const reports = await store.query({ collection: "reports", where: [["orderId", O]] });
    expect(reports.map((x) => [x.data.kind, x.data.version]).sort()).toEqual([["ai_report", 1], ["similarity_report", 1]]);
    expect((await store.query({ collection: "reportUploads", where: [["status", "used"]] })).length).toBe(2);
    expect((await store.query({ collection: "notifications", where: [["kind", "order.delivered"]] })).length).toBe(1);
    const history = await store.query({ collection: `orders/${O}/history` });
    expect(history.map((h) => h.data.to)).toContain("delivered");
  });
  it("refuses a missing required file and names it", async () => {
    await upload("ai_report", "ai.pdf", pdf("1"));
    await expect(r.submitReports(deps, { sellerId: S, orderId: O })).rejects.toThrow(/Missing: plagiarism report/);
    expect((await order()).status).toBe("assigned");
  });
  it("needs a screenshot when the order asks for one", async () => {
    await store.transaction(async (tx) => tx.update(`orders/${O}`, { requiresScreenshot: true }));
    await standard();
    await expect(r.submitReports(deps, { sellerId: S, orderId: O })).rejects.toThrow(/screenshot/);
    await upload("screenshot", "shot.png", PNG("x"));
    expect(await r.submitReports(deps, { sellerId: S, orderId: O })).toBe("delivered");
  });
  it("refuses two identical files, the buyer's own document, and contact details in the note", async () => {
    await upload("ai_report", "ai.pdf", pdf("same"));
    await upload("similarity_report", "sim.pdf", pdf("same"));
    await expect(r.submitReports(deps, { sellerId: S, orderId: O })).rejects.toThrow(/different file/);
    const sim = await upload("similarity_report", "sim.pdf", pdf("other"));
    await store.transaction(async (tx) => tx.update(`documents/d-${O}`, { sha256: (await tx.get(`reportUploads/${sim.id}`))!.sha256 }));
    await expect(r.submitReports(deps, { sellerId: S, orderId: O })).rejects.toThrow(/buyer's own document/);
    await store.transaction(async (tx) => tx.update(`documents/d-${O}`, { sha256: "unrelated" }));
    await expect(r.submitReports(deps, { sellerId: S, orderId: O, note: "call 0712345678" })).rejects.toThrow(/phone number/);
  });
  it("refuses a file already used on another order, and tells the administrators", async () => {
    await seedOrder("o2");
    const a = await upload("ai_report", "ai.pdf", pdf("ai-shared"), clean, S, "o2");
    await upload("similarity_report", "sim.pdf", pdf("sim-2"), clean, S, "o2");
    expect(await r.submitReports(deps, { sellerId: S, orderId: "o2" })).toBe("delivered");
    expect(a.outcome.accepted).toBe(true);
    await upload("ai_report", "ai.pdf", pdf("ai-shared"));
    await upload("similarity_report", "sim.pdf", pdf("sim-1"));
    expect(await r.submitReports(deps, { sellerId: S, orderId: O })).toBe("reused_file");
    expect((await order()).status).toBe("assigned");
    expect((await store.query({ collection: "notifications", where: [["kind", "report.reused"]] })).length).toBeGreaterThan(0);
    expect((await store.query({ collection: "auditLogs", where: [["action", "report.reused_file_refused"]] })).length).toBe(1);
  });
  it("cannot be submitted twice or by another checker", async () => {
    await standard();
    await r.submitReports(deps, { sellerId: S, orderId: O });
    await expect(r.submitReports(deps, { sellerId: S, orderId: O })).rejects.toMatchObject({ code: "CONFLICT" });
    await store.transaction(async (tx) => tx.create("sellers/other", { status: "active" }));
    await expect(r.submitReports(deps, { sellerId: "other", orderId: O })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("uses only the newest upload of each kind", async () => {
    const first = await upload("ai_report", "ai.pdf", pdf("old"));
    await standard("new");
    await r.submitReports(deps, { sellerId: S, orderId: O });
    expect((await store.get(`reportUploads/${first.id}`))!.status).not.toBe("used");
    const ai = (await store.query({ collection: "reports", where: [["kind", "ai_report"]] }))[0]!;
    expect(ai.data.sha256).not.toBe((await store.get(`reportUploads/${first.id}`))!.sha256);
  });
});

describe("scanning", () => {
  it("holds the set until every file is clean, then delivers", async () => {
    const [ai, sim] = [await upload("ai_report", "ai.pdf", pdf("1"), async () => "pending"), await upload("similarity_report", "sim.pdf", pdf("2"))];
    expect(await r.submitReports(deps, { sellerId: S, orderId: O })).toBe("awaiting_scan");
    expect(await order()).toMatchObject({ status: "assigned", reportsSubmittedAt: clock.toISOString() });
    expect((await r.adminPendingScans(store)).map((x) => [x.kind, x.item_id])).toEqual([["report", ai.id]]);
    expect(await r.adminRecordReportScan(deps, { adminId: "adm", uploadId: ai.id, clean: true, note: "Scanned locally" })).toBe("delivered");
    expect((await order()).status).toBe("delivered");
    expect(await r.adminPendingScans(store)).toEqual([]);
    expect(sim.id).toBeTruthy();
    await expect(r.adminRecordReportScan(deps, { adminId: "adm", uploadId: ai.id, clean: true, note: "Scanned again" })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("sends the whole set back to the checker when a file is infected", async () => {
    const ai = await upload("ai_report", "ai.pdf", pdf("1"), async () => "pending");
    const sim = await upload("similarity_report", "sim.pdf", pdf("2"));
    await r.submitReports(deps, { sellerId: S, orderId: O });
    expect(await r.adminRecordReportScan(deps, { adminId: "adm", uploadId: ai.id, clean: false, note: "Virus found" })).toBe("rejected");
    expect(await order()).toMatchObject({ status: "assigned", reportsSubmittedAt: null });
    expect((await store.get(`reportUploads/${sim.id}`))!.submittedAt).toBeNull();
    expect((await store.query({ collection: "notifications", where: [["kind", "report.infected"]] })).length).toBe(1);
    await upload("ai_report", "ai.pdf", pdf("fixed"));
    expect(await r.submitReports(deps, { sellerId: S, orderId: O })).toBe("delivered");
  });
  it("does not deliver after the buyer's deadline", async () => {
    const ai = await upload("ai_report", "ai.pdf", pdf("1"), async () => "pending");
    await upload("similarity_report", "sim.pdf", pdf("2"));
    await r.submitReports(deps, { sellerId: S, orderId: O });
    clock = new Date(at(301));
    expect(await r.adminRecordReportScan(deps, { adminId: "adm", uploadId: ai.id, clean: true, note: "Scanned late" })).toBe("nothing");
    expect((await order()).status).toBe("assigned");
  });
  it("scans a buyer's document", async () => {
    await store.transaction(async (tx) => tx.update(`documents/d-${O}`, { scanStatus: "pending", createdAt: at(-5) }));
    expect((await r.adminPendingScans(store)).map((x) => x.kind)).toEqual(["document"]);
    await r.adminRecordDocumentScan(deps, { adminId: "adm", documentId: `d-${O}`, clean: true, note: "Scanned locally" });
    expect((await store.get(`documents/d-${O}`))!.scanStatus).toBe("clean");
    await expect(r.adminRecordDocumentScan(deps, { adminId: "adm", documentId: `d-${O}`, clean: true, note: "Scanned again" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await r.adminScanFile(deps, "adm", "document", `d-${O}`)).toMatchObject({ storage_path: `vault/d-${O}` });
    expect(await r.adminScanFile(deps, "adm", "chat", "x")).toBeNull();
  });
});

describe("downloads and views", () => {
  async function delivered() {
    await standard();
    await r.submitReports(deps, { sellerId: S, orderId: O });
  }
  it("gives the buyer only their own delivered clean reports", async () => {
    await delivered();
    const rows = await r.buyerOrderReports(store, "b1", O);
    expect(rows.map((x) => x.kind)).toEqual(["ai_report", "similarity_report"]);
    expect(await r.buyerOrderReports(store, "someone", O)).toEqual([]);
    const file = await r.reportForDownload(deps, { uid: "b1", role: "buyer" }, O, rows[0]!.report_id);
    expect(file).toMatchObject({ name: "DC-1-ai-report.pdf", infected: false });
    expect(await r.reportForDownload(deps, { uid: "other", role: "buyer" }, O, rows[0]!.report_id)).toBeNull();
    expect(await r.reportForDownload(deps, { uid: S, role: "seller" }, O, rows[0]!.report_id)).toBeNull();
    expect(await r.reportForDownload(deps, { uid: "b1", role: "buyer" }, "o2", rows[0]!.report_id)).toBeNull();
  });
  it("shows the checker their files and jobs, and keeps rates and prices apart", async () => {
    await delivered();
    const files = await r.sellerReportFiles(store, S, O);
    expect(files).toHaveLength(2);
    expect(files.every((f) => f.status === "used" && f.version === 1)).toBe(true);
    expect(await r.sellerReportFiles(store, "other", O)).toEqual([]);
    const jobs = await r.sellerJobs(store, S);
    expect(jobs[0]).toMatchObject({ order_number: 1, rate_kes_cents: 8000, order_status: "delivered", service_name: "AI and plagiarism" });
    expect(JSON.stringify(jobs)).not.toMatch(/20000|price|buyerId|"b1"|Amina/);
  });
  it("lists working orders for the administrator", async () => {
    const queue = await r.adminOrderQueue(store);
    expect(queue).toEqual([expect.objectContaining({ order_id: O, buyer_name: "Amina Buyer", seller_name: "Sam Checker", document_scan: "clean", reports_submitted: false })]);
  });
});

describe("completion and deadlines", () => {
  async function delivered() {
    await standard();
    await r.submitReports(deps, { sellerId: S, orderId: O });
  }
  it("completes after the review window and records the checker's earning", async () => {
    await delivered();
    expect(await dueDeadlines(deps)).toEqual([]);
    clock = new Date(at(31));
    expect(await dueDeadlines(deps)).toEqual([O]);
    const summary = await sweepDeadlines(deps);
    expect(summary.outcomes).toEqual({ completed: 1 });
    expect(await order()).toMatchObject({ status: "completed", completedAt: clock.toISOString() });
    expect(await store.get(`sellerEarnings/${O}`)).toMatchObject({ sellerId: S, amountKesCents: 8000, status: "payable" });
    expect((await sweepDeadlines(deps)).due).toBe(0);
  });
  it("does not complete while a report claim is open, and holds pay for a serious one", async () => {
    await delivered();
    await store.transaction(async (tx) => tx.create("claims/c1", { orderId: O, sellerId: S, category: "incorrect_report", status: "open", severity: "standard" }));
    clock = new Date(at(31));
    expect(await processReviewEnd(deps, O)).toBe("nothing");
    await store.transaction(async (tx) => tx.update("claims/c1", { status: "resolved" }));
    await store.transaction(async (tx) => tx.create("claims/c2", { orderId: O, sellerId: S, category: "privacy_leak", status: "escalated", severity: "serious" }));
    expect(await processReviewEnd(deps, O)).toBe("completed");
    expect(await store.get(`sellerEarnings/${O}`)).toMatchObject({ status: "held" });
  });
  it("cancels handed-in reports that never cleared before the buyer's deadline, with credit", async () => {
    await upload("ai_report", "ai.pdf", pdf("1"), async () => "pending");
    await upload("similarity_report", "sim.pdf", pdf("2"));
    await r.submitReports(deps, { sellerId: S, orderId: O });
    clock = new Date(at(61));
    expect(await dueDeadlines(deps)).toEqual([]);
    clock = new Date(at(301));
    expect(await dueDeadlines(deps)).toEqual([O]);
    expect((await sweepDeadlines(deps)).outcomes).toEqual({ cancelled: 1 });
    expect((await order()).status).toBe("cancelled");
    expect((await store.query({ collection: "notifications", where: [["kind", "report.expired"]] })).length).toBe(1);
    expect((await store.get("creditBalances/b1"))!.balanceKesCents).toBe(20000);
  });
  it("still reopens an order whose checker never handed in anything", async () => {
    clock = new Date(at(61));
    expect((await sweepDeadlines(deps)).outcomes).toEqual({ reopened: 1 });
  });
});
