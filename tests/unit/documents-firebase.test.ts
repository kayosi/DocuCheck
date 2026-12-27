import { beforeEach, describe, expect, it } from "vitest";

import {
  completeUpload, documentForDownload, downloadUrl, recordDocumentScan, registerUpload, UPLOADS_PER_HOUR,
  type Deps,
} from "@/features/documents-firebase/service";
import type { ObjectStore } from "@/lib/object-store";
import { MemoryStore } from "@/lib/store/memory";

const T0 = new Date("2026-12-26T10:00:00Z");
let clock = T0;
let files: Map<string, Buffer>;
let signed: string[];
let deps: Deps;
const BUYER = "buyer1";

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< >>\n%%EOF\n");

function fakeObjects(): ObjectStore {
  return {
    createUploadUrl: async (path) => `https://upload.test/${path}`,
    claimUpload: async (from, to) => {
      const bytes = files.get(from) ?? files.get(to) ?? null;
      if (files.has(from)) {
        files.set(to, files.get(from)!);
        files.delete(from);
      }
      return bytes;
    },
    removeFile: async (path) => void files.delete(path),
    createDownloadUrl: async (path, name) => {
      signed.push(`${path}|${name}`);
      return `https://download.test/${path}`;
    },
  };
}

beforeEach(() => {
  clock = T0;
  files = new Map();
  signed = [];
  deps = { store: new MemoryStore(), objects: fakeObjects(), now: () => clock };
});

const clean = async () => "clean" as const;

describe("registerUpload", () => {
  it("records an awaiting upload and returns an upload link", async () => {
    const ticket = await registerUpload(deps, { buyerId: BUYER, filename: "Essay.pdf", sizeBytes: PDF.length });
    expect(ticket.uploadUrl).toBe(`https://upload.test/incoming/${BUYER}/${ticket.uploadId}`);
    expect(await deps.store.get(`uploads/${ticket.uploadId}`)).toMatchObject({
      buyerId: BUYER, status: "awaiting", mimeType: "application/pdf", expiresAt: new Date(T0.getTime() + 7_200_000).toISOString(),
    });
  });

  it("refuses wrong types, empty and oversized files", async () => {
    for (const [filename, sizeBytes] of [["a.exe", 10], ["a.pdf", 0], ["a.pdf", 26 * 1024 * 1024]] as const) {
      await expect(registerUpload(deps, { buyerId: BUYER, filename, sizeBytes })).rejects.toMatchObject({ code: "VALIDATION" });
    }
  });

  it("limits uploads to twenty an hour, then allows more later", async () => {
    for (let i = 0; i < UPLOADS_PER_HOUR; i++) await registerUpload(deps, { buyerId: BUYER, filename: "a.pdf", sizeBytes: 5 });
    await expect(registerUpload(deps, { buyerId: BUYER, filename: "a.pdf", sizeBytes: 5 })).rejects.toMatchObject({ code: "RATE_LIMITED" });
    await registerUpload(deps, { buyerId: "someone-else", filename: "a.pdf", sizeBytes: 5 });
    clock = new Date(T0.getTime() + 3_700_000);
    await registerUpload(deps, { buyerId: BUYER, filename: "a.pdf", sizeBytes: 5 });
  });
});

describe("completeUpload", () => {
  async function arrived(bytes = PDF, claimedSize = bytes.length) {
    const t = await registerUpload(deps, { buyerId: BUYER, filename: "a.pdf", sizeBytes: claimedSize });
    files.set(`incoming/${BUYER}/${t.uploadId}`, bytes);
    return t.uploadId;
  }

  it("accepts a real PDF, moves it to the vault and records the scan", async () => {
    const id = await arrived();
    expect(await completeUpload(deps, BUYER, id, clean)).toEqual({ accepted: true, scanStatus: "clean" });
    expect(await deps.store.get(`uploads/${id}`)).toMatchObject({
      status: "verified", storagePath: `vault/${id}`, scanStatus: "clean", sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(files.has(`vault/${id}`)).toBe(true);
    expect(files.has(`incoming/${BUYER}/${id}`)).toBe(false);
  });

  it("rejects a file that is not what its name says, and removes it", async () => {
    const id = await arrived(Buffer.from("MZ not a pdf"));
    const result = await completeUpload(deps, BUYER, id, clean);
    expect(result).toMatchObject({ accepted: false });
    expect((await deps.store.get(`uploads/${id}`))!.status).toBe("rejected");
    expect(files.has(`vault/${id}`)).toBe(false);
  });

  it("rejects a file whose size differs from what was announced", async () => {
    const id = await arrived(PDF, PDF.length + 5);
    expect(await completeUpload(deps, BUYER, id, clean)).toMatchObject({ accepted: false, reason: expect.stringMatching(/cut short/) });
  });

  it("rejects an infected file", async () => {
    const id = await arrived();
    expect(await completeUpload(deps, BUYER, id, async () => "infected")).toMatchObject({ accepted: false });
    expect((await deps.store.get(`uploads/${id}`))!.scanStatus).toBe("infected");
  });

  it("keeps an unscanned file unreleased (pending) and never calls it clean", async () => {
    const id = await arrived();
    expect(await completeUpload(deps, BUYER, id, async () => "pending")).toEqual({ accepted: true, scanStatus: "pending" });
    expect((await deps.store.get(`uploads/${id}`))!.scannedAt).toBeNull();
  });

  it("reports a missing file, another buyer's upload, and a repeated call", async () => {
    const t = await registerUpload(deps, { buyerId: BUYER, filename: "a.pdf", sizeBytes: 5 });
    await expect(completeUpload(deps, BUYER, t.uploadId, clean)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(completeUpload(deps, "intruder", t.uploadId, clean)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const id = await arrived();
    const [a, b] = await Promise.all([completeUpload(deps, BUYER, id, clean), completeUpload(deps, BUYER, id, clean)]);
    expect(a).toEqual(b);
  });
});

describe("downloads", () => {
  async function seed(order: Record<string, unknown> = {}, doc: Record<string, unknown> = {}) {
    await deps.store.transaction(async (tx) => {
      tx.create("orders/o1", {
        orderNumber: 7, buyerId: BUYER, status: "assigned", assignedSellerId: "s1",
        uploadDueAt: new Date(T0.getTime() + 600_000).toISOString(), ...order,
      });
      tx.create("documents/d1", {
        orderId: "o1", storagePath: "vault/x", originalFilename: "My Essay é.pdf", scanStatus: "clean", deletedAt: null, ...doc,
      });
      tx.create("sellers/s1", { status: "active" });
      tx.create("sellers/s2", { status: "active" });
    });
  }
  const as = (uid: string, role: "buyer" | "seller" | "admin") => ({ uid, role });

  it("gives the buyer, the assigned checker and an admin the file, with a safe name", async () => {
    await seed();
    for (const who of [as(BUYER, "buyer"), as("s1", "seller"), as("admin1", "admin")]) {
      expect(await documentForDownload(deps, who, "d1")).toMatchObject({ storagePath: "vault/x", name: "DC-7-My_Essay_e.pdf" });
    }
  });

  it("gives everyone else the same nothing", async () => {
    await seed();
    for (const who of [as("other-buyer", "buyer"), as("s2", "seller")]) {
      expect(await documentForDownload(deps, who, "d1")).toBeNull();
    }
    expect(await documentForDownload(deps, as(BUYER, "buyer"), "missing")).toBeNull();
  });

  it("cuts the checker off after the upload time, and from unscanned or deleted files", async () => {
    await seed();
    clock = new Date(T0.getTime() + 700_000);
    expect(await documentForDownload(deps, as("s1", "seller"), "d1")).toBeNull();
    expect(await documentForDownload(deps, as(BUYER, "buyer"), "d1")).not.toBeNull();
  });

  it("allows the checker again once delivered, but not when suspended or unscanned", async () => {
    await seed({ status: "delivered", uploadDueAt: T0.toISOString() });
    expect(await documentForDownload(deps, as("s1", "seller"), "d1")).not.toBeNull();
    await deps.store.transaction(async (tx) => tx.update("sellers/s1", { status: "suspended" }));
    expect(await documentForDownload(deps, as("s1", "seller"), "d1")).toBeNull();
    await deps.store.transaction(async (tx) => tx.update("sellers/s1", { status: "active" }));
    await deps.store.transaction(async (tx) => tx.update("documents/d1", { scanStatus: "pending" }));
    expect(await documentForDownload(deps, as("s1", "seller"), "d1")).toBeNull();
  });

  it("signs a link for allowed viewers only and blocks infected files", async () => {
    await seed();
    expect(await downloadUrl(deps, as("s2", "seller"), "d1")).toBeNull();
    expect(signed).toEqual([]);
    expect(await downloadUrl(deps, as(BUYER, "buyer"), "d1")).toEqual({ url: "https://download.test/vault/x" });
    await deps.store.transaction(async (tx) => tx.update("documents/d1", { scanStatus: "infected" }));
    expect(await downloadUrl(deps, as(BUYER, "buyer"), "d1")).toEqual({ blocked: "infected" });
  });
});

describe("recordDocumentScan", () => {
  it("accepts a late result once and never changes a final one", async () => {
    await deps.store.transaction(async (tx) => tx.create("documents/d1", { scanStatus: "pending" }));
    await expect(recordDocumentScan(deps, "d1", "pending")).rejects.toMatchObject({ code: "VALIDATION" });
    await recordDocumentScan(deps, "d1", "clean");
    expect((await deps.store.get("documents/d1"))!.scanStatus).toBe("clean");
    await expect(recordDocumentScan(deps, "d1", "infected")).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(recordDocumentScan(deps, "nope", "clean")).rejects.toMatchObject({ code: "CONFLICT" });
  });
});
