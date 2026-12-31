import { beforeEach, describe, expect, it } from "vitest";

import { placeOrder } from "@/features/orders-firebase/engine";
import { completeEvidenceUpload, getEvidenceDetails, registerEvidenceUpload, type EvidenceDeps } from "@/features/orders-firebase/evidence";
import { getAdminPayment } from "@/features/orders-firebase/finance-views";
import { submitPayment } from "@/features/orders-firebase/payments";
import type { ObjectStore } from "@/lib/object-store";
import { MemoryStore } from "@/lib/store/memory";

const T0 = new Date("2026-12-26T10:00:00Z");
let clock = T0;
let store: MemoryStore;
let files: Map<string, Buffer>;
let deps: EvidenceDeps;
const at = (m: number) => new Date(T0.getTime() + m * 60_000).toISOString();
const idOf = (p: string) => p.split("/")[1]!;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("....IEND....")]);

const objects = (): ObjectStore => ({
  createUploadUrl: async (p) => `https://upload.test/${p}`,
  claimUpload: async (from, to) => { const b = files.get(from) ?? null; if (b) { files.set(to, b); files.delete(from); } return b; },
  removeFile: async (p) => void files.delete(p),
  createDownloadUrl: async (p) => `https://download.test/${p}`,
});

async function order(n: number, buyer = "b1") {
  await store.transaction(async (tx) =>
    tx.create(`uploads/up${n}`, { buyerId: buyer, status: "verified", scanStatus: "clean", expiresAt: at(600), storagePath: `v/${n}`, originalFilename: "a.pdf", mimeType: "application/pdf", sizeBytes: 5, sha256: "x", scannedAt: at(0), orderId: null }),
  );
  const id = await placeOrder(deps, { buyerId: buyer, uploadId: `up${n}`, priceId: "p1", exchangeRateId: 5, requiresScreenshot: false, evidenceNote: "" });
  const [req] = await store.query({ collection: "paymentRequests", where: [["orderId", id], ["currency", "USDT"]] });
  return { id, requestId: idOf(req!.path) };
}
async function screenshot(buyer: string, orderId: string, bytes = PNG, name = "pay.png") {
  const t = await registerEvidenceUpload(deps, { buyerId: buyer, orderId, filename: name, sizeBytes: bytes.length });
  files.set(`incoming/${buyer}/${t.uploadId}`, bytes);
  const outcome = await completeEvidenceUpload(deps, buyer, t.uploadId, async () => "clean");
  return { ...t, outcome };
}

beforeEach(async () => {
  clock = T0; files = new Map(); store = new MemoryStore();
  deps = { store, objects: objects(), now: () => clock };
  await store.transaction(async (tx) => {
    for (const b of ["b1", "b2"]) tx.create(`users/${b}`, { role: "buyer", status: "active", fullName: `Buyer ${b}`, email: `${b}@example.com`, phone: null, createdAt: at(0) });
    tx.create("serviceTypes/ai", { name: "AI check", isActive: true });
    tx.create("buyerPrices/p1", { serviceTypeId: "ai", priceKesCents: 20000, turnaroundMinutes: 120, retired: false });
    tx.create("settings/exchangeRate", { id: 5, kesPerUsdt: "129.00" });
    tx.create("paymentMethods/usdt", { retired: false, currency: "USDT", name: "Binance Pay", receiver: "123456789", instructions: "Send", provider: "binance_pay" });
  });
});

describe("payment screenshots", () => {
  it("checks the file type and size, and the order", async () => {
    const a = await order(1);
    await expect(registerEvidenceUpload(deps, { buyerId: "b1", orderId: a.id, filename: "x.exe", sizeBytes: 10 })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(registerEvidenceUpload(deps, { buyerId: "b1", orderId: a.id, filename: "x.png", sizeBytes: 11 * 1024 * 1024 })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(registerEvidenceUpload(deps, { buyerId: "b2", orderId: a.id, filename: "x.png", sizeBytes: 10 })).rejects.toMatchObject({ code: "CONFLICT" });
    const t = await registerEvidenceUpload(deps, { buyerId: "b1", orderId: a.id, filename: "x.png", sizeBytes: 10 });
    expect(t.headers).toMatchObject({ "content-type": "image/png", "x-goog-content-length-range": "0,10485760" });
  });

  it("rejects a file that is not the image it claims, and keeps no copy", async () => {
    const a = await order(1);
    const bad = await screenshot("b1", a.id, Buffer.from("not an image at all"));
    expect(bad.outcome).toMatchObject({ accepted: false });
    expect(files.size).toBe(0);
    const ok = await screenshot("b1", a.id);
    expect(ok.outcome).toEqual({ accepted: true, scanStatus: "clean" });
  });

  it("limits uploads to 20 an hour", async () => {
    const a = await order(1);
    for (let i = 0; i < 20; i++) await registerEvidenceUpload(deps, { buyerId: "b1", orderId: a.id, filename: "x.png", sizeBytes: 10 });
    await expect(registerEvidenceUpload(deps, { buyerId: "b1", orderId: a.id, filename: "x.png", sizeBytes: 10 })).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });

  it("only its buyer can finish an upload", async () => {
    const a = await order(1);
    const t = await registerEvidenceUpload(deps, { buyerId: "b1", orderId: a.id, filename: "x.png", sizeBytes: PNG.length });
    await expect(completeEvidenceUpload(deps, "b2", t.uploadId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("attaches to the payment once, and shows the administrator where else it appears", async () => {
    const a = await order(1);
    const b = await order(2);
    const s = await screenshot("b1", a.id);
    await expect(submitPayment(deps, { buyerId: "b1", requestId: a.requestId, transactionId: "TX-EV-0001", evidenceUploadId: "nope" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await submitPayment(deps, { buyerId: "b1", requestId: a.requestId, transactionId: "TX-EV-0001", evidenceUploadId: s.uploadId })).toBe("submitted");
    const [pay] = await store.query({ collection: "payments", where: [["orderId", a.id]] });
    const paymentId = idOf(pay!.path);
    const detail = await getAdminPayment(store, paymentId);
    expect(detail?.evidence_storage_path).toBe(`vault/${s.uploadId}`);
    expect(await getEvidenceDetails(store, paymentId)).toEqual({ mimeType: "image/png", reusedElsewhere: 0 });
    // A used screenshot cannot be attached to another payment.
    await expect(submitPayment(deps, { buyerId: "b1", requestId: b.requestId, transactionId: "TX-EV-0002", evidenceUploadId: s.uploadId })).rejects.toMatchObject({ code: "CONFLICT" });
    // The same picture sent again for another payment is flagged.
    const again = await screenshot("b1", b.id);
    await submitPayment(deps, { buyerId: "b1", requestId: b.requestId, transactionId: "TX-EV-0002", evidenceUploadId: again.uploadId });
    expect(await getEvidenceDetails(store, paymentId)).toMatchObject({ reusedElsewhere: 1 });
  });

  it("refuses another buyer's screenshot, another order's, and an expired one", async () => {
    const a = await order(1);
    const c = await order(3, "b2");
    const mine = await screenshot("b1", a.id);
    await expect(submitPayment(deps, { buyerId: "b2", requestId: c.requestId, transactionId: "TX-EV-0003", evidenceUploadId: mine.uploadId })).rejects.toMatchObject({ code: "CONFLICT" });
    const b = await order(2);
    await expect(submitPayment(deps, { buyerId: "b1", requestId: b.requestId, transactionId: "TX-EV-0004", evidenceUploadId: mine.uploadId })).rejects.toMatchObject({ code: "CONFLICT" });
    clock = new Date(T0.getTime() + 25 * 3_600_000);
    await expect(submitPayment(deps, { buyerId: "b1", requestId: a.requestId, transactionId: "TX-EV-0005", evidenceUploadId: mine.uploadId })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("a screenshot alone never confirms a payment", async () => {
    const a = await order(1);
    const s = await screenshot("b1", a.id);
    await submitPayment(deps, { buyerId: "b1", requestId: a.requestId, transactionId: "TX-EV-0006", evidenceUploadId: s.uploadId });
    expect((await store.get(`orders/${a.id}`))?.status).toBe("awaiting_payment");
    expect((await store.query({ collection: "payments" }))[0]?.data.status).toBe("pending");
  });
});
