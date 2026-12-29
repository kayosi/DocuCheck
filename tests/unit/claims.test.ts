import { beforeEach, describe, expect, it } from "vitest";

import * as c from "@/features/orders-firebase/claims";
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


async function deliver() {
  await standard();
  expect(await r.submitReports(deps, { sellerId: S, orderId: O })).toBe("delivered");
}
const claimOf = async (id: string) => (await store.get(`claims/${id}`))!;
const BAD = "The AI score does not match what I checked";
const minutes = (m: number) => { clock = new Date(clock.getTime() + m * 60_000); };

describe("opening a claim", () => {
  it("opens a standard claim inside the review window and tells the checker", async () => {
    await deliver();
    const id = await c.openClaim(deps, { buyerId: "b1", orderId: O, category: "incorrect_report", description: BAD });
    expect(await claimOf(id)).toMatchObject({ status: "open", severity: "standard", sellerId: S, buyerId: "b1" });
    expect((await store.query({ collection: "notifications", where: [["kind", "claim.opened"]] })).length).toBe(2);
    expect((await c.adminClaimEvents(store, id)).map((e) => e.event)).toEqual(["Reported"]);
  });
  it("refuses after the window, for another buyer, with contact details, short text, and a second open claim", async () => {
    await deliver();
    await expect(c.openClaim(deps, { buyerId: "b2", orderId: O, category: "quality", description: BAD })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(c.openClaim(deps, { buyerId: "b1", orderId: O, category: "quality", description: "short" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(c.openClaim(deps, { buyerId: "b1", orderId: O, category: "quality", description: "email me at a@b.com please" })).rejects.toThrow(/email address/);
    await c.openClaim(deps, { buyerId: "b1", orderId: O, category: "quality", description: BAD });
    await expect(c.openClaim(deps, { buyerId: "b1", orderId: O, category: "other", description: BAD })).rejects.toMatchObject({ code: "CONFLICT" });
    minutes(31);
    await expect(c.openClaim(deps, { buyerId: "b1", orderId: O, category: "missing_report", description: BAD })).rejects.toThrow(/time to report/);
  });
  it("a serious claim suspends the checker, holds pay and alerts the administrators", async () => {
    await deliver();
    const id = await c.openClaim(deps, { buyerId: "b1", orderId: O, category: "suspected_fake_report", description: "This report looks edited" });
    expect(await claimOf(id)).toMatchObject({ status: "escalated", severity: "serious" });
    expect((await store.get(`sellers/${S}`))!.status).toBe("suspended");
    expect((await store.query({ collection: "notifications", where: [["kind", "claim.opened"], ["audience", "admin"]] })).length).toBe(1);
  });
  it("a privacy claim after completion holds an earning already recorded", async () => {
    await deliver();
    minutes(31);
    await processReviewEnd(deps, O);
    expect((await store.get(`sellerEarnings/${O}`))!.status).toBe("payable");
    const id = await c.openClaim(deps, { buyerId: "b1", orderId: O, category: "privacy_leak", description: "My essay appeared online" });
    expect((await store.get(`sellerEarnings/${O}`))).toMatchObject({ status: "held" });
    await c.adminResolveClaim(deps, { adminId: "adm", claimId: id, action: "reject", note: "Nothing found after checking" });
    expect((await store.get(`sellerEarnings/${O}`))).toMatchObject({ status: "payable", holdReason: null });
  });
  it("payment and cash-refund claims need no order and are one-per-kind", async () => {
    const id = await c.openClaim(deps, { buyerId: "b1", category: "payment_problem", description: "I paid but nothing happened" });
    expect(await claimOf(id)).toMatchObject({ sellerId: null, status: "escalated" });
    await expect(c.openClaim(deps, { buyerId: "b1", category: "payment_problem", description: "I paid but nothing happened" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(c.openClaim(deps, { buyerId: "b1", category: "privacy_leak", description: "My essay appeared online" })).rejects.toThrow(/Choose the order/);
    await c.openClaim(deps, { buyerId: "b1", category: "cash_refund_demand", orderId: O, description: "Please refund me in cash" });
  });
  it("limits ten reports a day", async () => {
    await deliver();
    for (let i = 0; i < 10; i++) {
      const id = await c.openClaim(deps, { buyerId: "b1", category: "payment_problem", description: `Problem number ${i} with payment` }).catch(() => null);
      if (id) await store.transaction(async (tx) => tx.update(`claims/${id}`, { status: "resolved" }));
    }
    await expect(c.openClaim(deps, { buyerId: "b1", category: "payment_problem", description: "One more problem with payment" })).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });
});

describe("the checker's answer", () => {
  it("lets the checker correct the reports, and the buyer accept them", async () => {
    await deliver();
    const id = await c.openClaim(deps, { buyerId: "b1", orderId: O, category: "incorrect_report", description: BAD });
    // Correction mode accepts uploads of only the files that change.
    const ai = await upload("ai_report", "ai.pdf", pdf("fixed"));
    expect(ai.outcome.accepted).toBe(true);
    expect(await r.submitReports(deps, { sellerId: S, orderId: O, note: "Re-ran the check" })).toBe("corrected");
    expect(await claimOf(id)).toMatchObject({ status: "corrected", sellerAction: "corrected" });
    const current = (await store.query({ collection: "reports", where: [["orderId", O]] })).filter((x) => !x.data.supersededAt);
    expect(current.map((x) => [x.data.kind, x.data.version]).sort()).toEqual([["ai_report", 2], ["similarity_report", 1]]);
    expect((await order()).reviewEndsAt).toBe(new Date(clock.getTime() + 1_800_000).toISOString());
    await c.closeClaimAsBuyer(deps, { buyerId: "b1", claimId: id });
    expect(await claimOf(id)).toMatchObject({ status: "resolved" });
    expect((await order()).status).toBe("completed");
    expect(await store.get(`sellerEarnings/${O}`)).toMatchObject({ status: "payable" });
  });
  it("refuses a corrected file identical to the delivered one, and any submission without a claim", async () => {
    await deliver();
    await expect(r.registerReportUpload(deps, { sellerId: S, orderId: O, kind: "ai_report", filename: "a.pdf", sizeBytes: 5 })).rejects.toThrow(/not accepting/);
    await c.openClaim(deps, { buyerId: "b1", orderId: O, category: "quality", description: BAD });
    await upload("ai_report", "ai.pdf", pdf("ai" + "a"));
    await expect(r.submitReports(deps, { sellerId: S, orderId: O })).rejects.toThrow(/same as the one already delivered/);
  });
  it("needs at least one corrected file and stops after the answer time", async () => {
    await deliver();
    await c.openClaim(deps, { buyerId: "b1", orderId: O, category: "quality", description: BAD });
    await expect(r.submitReports(deps, { sellerId: S, orderId: O })).rejects.toThrow(/at least one corrected file/);
    minutes(31);
    await expect(r.registerReportUpload(deps, { sellerId: S, orderId: O, kind: "ai_report", filename: "a.pdf", sizeBytes: 5 })).rejects.toThrow(/not accepting/);
  });
  it("holds corrected reports until scanned, and an infected one reopens the answer", async () => {
    await deliver();
    const id = await c.openClaim(deps, { buyerId: "b1", orderId: O, category: "quality", description: BAD });
    const ai = await upload("ai_report", "ai.pdf", pdf("fixed"), async () => "pending");
    expect(await r.submitReports(deps, { sellerId: S, orderId: O })).toBe("awaiting_scan");
    expect((await claimOf(id)).status).toBe("open");
    expect(await r.adminRecordReportScan(deps, { adminId: "adm", uploadId: ai.id, clean: false, note: "Virus found" })).toBe("rejected");
    expect((await claimOf(id)).sellerAction).toBeNull();
    const again = await upload("ai_report", "ai.pdf", pdf("fixed2"), async () => "pending");
    await r.submitReports(deps, { sellerId: S, orderId: O });
    expect(await r.adminRecordReportScan(deps, { adminId: "adm", uploadId: again.id, clean: true, note: "Scanned locally" })).toBe("delivered");
    expect((await claimOf(id)).status).toBe("corrected");
  });
  it("lets the checker disagree, which makes it serious and goes to the administrator", async () => {
    await deliver();
    const id = await c.openClaim(deps, { buyerId: "b1", orderId: O, category: "incorrect_report", description: BAD });
    await expect(c.respondToClaim(deps, { sellerId: "other", claimId: id, note: "I disagree with this" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(c.respondToClaim(deps, { sellerId: S, claimId: id, note: "write me on 0712345678" })).rejects.toThrow(/phone number/);
    await c.respondToClaim(deps, { sellerId: S, claimId: id, note: "The scores are as the tool gave them" });
    expect(await claimOf(id)).toMatchObject({ status: "seller_responded", severity: "serious", sellerAction: "disagreed" });
    await expect(c.respondToClaim(deps, { sellerId: S, claimId: id, note: "Another note" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await c.adminListClaims(store, "needs_decision")).map((x) => x.id)).toEqual([id]);
    expect(await c.countClaims(store, "needs_decision")).toBe(1);
  });
});

describe("deadlines", () => {
  it("sends an unanswered claim to the administrator", async () => {
    await deliver();
    const id = await c.openClaim(deps, { buyerId: "b1", orderId: O, category: "quality", description: BAD });
    expect(await dueDeadlines(deps)).toEqual([]);
    minutes(31);
    expect(await dueDeadlines(deps)).toEqual([O]);
    expect((await sweepDeadlines(deps)).outcomes).toEqual({ escalated: 1 });
    expect(await claimOf(id)).toMatchObject({ status: "escalated", severity: "serious" });
    expect((await order()).status).toBe("delivered");
    expect((await c.adminClaimEvents(store, id)).map((e) => e.event)).toEqual(["Reported", "Sent to the administrator"]);
  });
  it("completes after an uncontested correction when the review time ends", async () => {
    await deliver();
    const id = await c.openClaim(deps, { buyerId: "b1", orderId: O, category: "quality", description: BAD });
    await upload("ai_report", "ai.pdf", pdf("fixed"));
    await r.submitReports(deps, { sellerId: S, orderId: O });
    minutes(31);
    expect((await sweepDeadlines(deps)).outcomes).toEqual({ completed: 1 });
    expect(await claimOf(id)).toMatchObject({ status: "resolved", resolutionNote: "The corrected reports were not contested" });
  });
  it("lets the buyer reject a correction, which escalates and holds pay", async () => {
    await deliver();
    const id = await c.openClaim(deps, { buyerId: "b1", orderId: O, category: "quality", description: BAD });
    await upload("ai_report", "ai.pdf", pdf("fixed"));
    await r.submitReports(deps, { sellerId: S, orderId: O });
    await expect(c.rejectCorrection(deps, { buyerId: "b1", claimId: id, note: "short" })).rejects.toMatchObject({ code: "VALIDATION" });
    await c.rejectCorrection(deps, { buyerId: "b1", claimId: id, note: "The score is still different from mine" });
    expect(await claimOf(id)).toMatchObject({ status: "escalated", severity: "serious" });
    minutes(31);
    await processReviewEnd(deps, O);
    expect((await order()).status).toBe("delivered");
  });
});

describe("the administrator decides", () => {
  async function escalated(category = "incorrect_report") {
    await deliver();
    const id = await c.openClaim(deps, { buyerId: "b1", orderId: O, category, description: BAD });
    if (category !== "suspected_fake_report") await c.respondToClaim(deps, { sellerId: S, claimId: id, note: "The scores are as the tool gave them" });
    return id;
  }
  it("rejects a claim and completes the order", async () => {
    const id = await escalated();
    await c.adminResolveClaim(deps, { adminId: "adm", claimId: id, action: "reject", note: "The reports are right" });
    expect(await claimOf(id)).toMatchObject({ status: "rejected", resolvedBy: "adm" });
    expect((await order()).status).toBe("completed");
    expect((await store.get(`sellerEarnings/${O}`))!.status).toBe("payable");
    await expect(c.adminResolveClaim(deps, { adminId: "adm", claimId: id, action: "reject", note: "The reports are right" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await store.query({ collection: "auditLogs", where: [["action", "claim.resolved"]] })).length).toBe(1);
  });
  it("refunds: cancels the order and credits the buyer in full", async () => {
    const id = await escalated();
    await c.adminResolveClaim(deps, { adminId: "adm", claimId: id, action: "refund", note: "The reports were wrong" });
    expect(await claimOf(id)).toMatchObject({ status: "upheld" });
    expect((await order()).status).toBe("cancelled");
    expect((await store.get("creditBalances/b1"))!.balanceKesCents).toBe(20000);
    expect((await store.query({ collection: "assignments", where: [["orderId", O]] }))[0]!.data.releaseReason).toBe("order_cancelled");
  });
  it("refuses a refund while a payment is pending", async () => {
    const id = await escalated();
    await store.transaction(async (tx) => tx.create("payments/p1", { orderId: O, buyerId: "b1", status: "pending" }));
    await expect(c.adminResolveClaim(deps, { adminId: "adm", claimId: id, action: "refund", note: "The reports were wrong" })).rejects.toThrow(/pending payment/);
  });
  it("sends a claim back to the checker for a fresh answer time", async () => {
    const id = await escalated();
    await c.adminResolveClaim(deps, { adminId: "adm", claimId: id, action: "send_back", note: "Please check again" });
    expect(await claimOf(id)).toMatchObject({ status: "open", severity: "standard", sellerAction: null });
    await upload("ai_report", "ai.pdf", pdf("fixed"));
    expect(await r.submitReports(deps, { sellerId: S, orderId: O })).toBe("corrected");
  });
  it("can send a claim back twice and escalate it again without clashing notices", async () => {
    const id = await escalated();
    await c.adminResolveClaim(deps, { adminId: "adm", claimId: id, action: "send_back", note: "Please check again" });
    minutes(1);
    await c.respondToClaim(deps, { sellerId: S, claimId: id, note: "Still the same result" });
    minutes(1);
    await c.adminResolveClaim(deps, { adminId: "adm", claimId: id, action: "send_back", note: "One more look please" });
    minutes(31);
    expect((await sweepDeadlines(deps)).outcomes).toEqual({ escalated: 1 });
    expect(await claimOf(id)).toMatchObject({ status: "escalated" });
  });
  it("upholds a claim on a completed order and voids the unpaid earning", async () => {
    await deliver();
    minutes(31);
    await processReviewEnd(deps, O);
    const id = await c.openClaim(deps, { buyerId: "b1", orderId: O, category: "privacy_leak", description: "My essay appeared online" });
    await c.adminResolveClaim(deps, { adminId: "adm", claimId: id, action: "uphold", note: "Confirmed after review" });
    expect(await store.get(`sellerEarnings/${O}`)).toMatchObject({ status: "voided" });
    await expect(c.adminResolveClaim(deps, { adminId: "adm", claimId: id, action: "uphold", note: "Again" })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("refuses uphold while the order is still delivered and close for a checker's claim", async () => {
    const id = await escalated();
    await expect(c.adminResolveClaim(deps, { adminId: "adm", claimId: id, action: "uphold", note: "Confirmed after review" })).rejects.toThrow(/refund or send back/);
    await expect(c.adminResolveClaim(deps, { adminId: "adm", claimId: id, action: "close", note: "Closing this" })).rejects.toThrow(/Use reject/);
    await expect(c.adminResolveClaim(deps, { adminId: "adm", claimId: id, action: "nonsense", note: "Closing this" })).rejects.toMatchObject({ code: "VALIDATION" });
  });
  it("closes a payment claim and tells only the buyer", async () => {
    const id = await c.openClaim(deps, { buyerId: "b1", category: "payment_problem", description: "I paid but nothing happened" });
    await expect(c.adminResolveClaim(deps, { adminId: "adm", claimId: id, action: "reject", note: "Not a checker claim" })).rejects.toThrow(/Close this claim instead/);
    await c.adminResolveClaim(deps, { adminId: "adm", claimId: id, action: "close", note: "Payment found and applied" });
    expect((await store.query({ collection: "notifications", where: [["kind", "claim.resolved"]] })).map((n) => n.data.userId)).toEqual(["b1"]);
  });
});

describe("views keep the sides apart", () => {
  it("shows the buyer and the checker only their own side", async () => {
    await deliver();
    const id = await c.openClaim(deps, { buyerId: "b1", orderId: O, category: "incorrect_report", description: BAD });
    await c.respondToClaim(deps, { sellerId: S, claimId: id, note: "The scores are as the tool gave them" });
    const buyer = await c.buyerClaims(store, "b1");
    expect(buyer[0]).toMatchObject({ order_number: 1, status: "seller_responded", seller_action: "disagreed" });
    expect(JSON.stringify(buyer)).not.toMatch(/The scores are as|"8000"|sellerId/);
    const seller = await c.sellerClaims(store, S, O);
    expect(seller[0]).toMatchObject({ description: BAD, seller_response: "The scores are as the tool gave them" });
    expect(JSON.stringify(seller)).not.toMatch(/"b1"|Amina|20000|buyerId/);
    expect(await c.buyerClaims(store, "b2")).toEqual([]);
    await c.openClaim(deps, { buyerId: "b1", category: "payment_problem", description: "I paid but nothing happened" });
    expect((await c.sellerClaims(store, S)).every((x) => x.category !== "payment_problem")).toBe(true);
  });
  it("gives the administrator the whole claim with its history", async () => {
    await deliver();
    const id = await c.openClaim(deps, { buyerId: "b1", orderId: O, category: "incorrect_report", description: BAD });
    expect(await c.adminGetClaim(store, id)).toMatchObject({ id, buyer_id: "b1", seller_id: S, orders: { order_number: 1, status: "delivered" } });
    expect(await c.adminGetClaim(store, "missing")).toBeNull();
    expect(await c.countClaims(store, "unresolved")).toBe(1);
  });
});

describe("system cases", () => {
  it("opens one case per key and one fault per hour", async () => {
    const first = await c.openSystemCase(deps, { category: "payment_problem", buyerId: "b1", orderId: O, key: "payment-mismatch:p1", description: "Amount does not match" });
    expect(first).toBeTruthy();
    expect(await c.openSystemCase(deps, { category: "payment_problem", buyerId: "b1", orderId: O, key: "payment-mismatch:p1", description: "Amount does not match" })).toBeNull();
    expect(await c.recordSystemFault(deps, "payments-down", "Provider is failing")).toBe(true);
    expect(await c.recordSystemFault(deps, "payments-down", "Provider is failing")).toBe(false);
    const open = (await c.adminListClaims(store, "needs_decision")).find((x) => x.category === "system_fault")!;
    await c.adminResolveClaim(deps, { adminId: "adm", claimId: open.id, action: "close", note: "Fixed by the provider" });
    expect(await c.recordSystemFault(deps, "payments-down", "Provider is failing again")).toBe(false);
    minutes(61);
    expect(await c.recordSystemFault(deps, "payments-down", "Provider is failing again")).toBe(true);
    await expect(c.recordSystemFault(deps, "Bad Key!", "x")).rejects.toMatchObject({ code: "VALIDATION" });
  });
});
