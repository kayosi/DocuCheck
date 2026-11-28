import { createHash } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { pdf } from "./files";

// What the server does with a file once the browser says it has sent it, and
// who may start, finish or download one.

const BUYER = "3f0e8c9a-5b1d-4c7e-9a2f-1d6b4e8c0a11";
const UPLOAD = "8a1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const ORDER = "b7c6d5e4-f3a2-4b1c-9d8e-7f6a5b4c3d2e";

const session = { role: "buyer" as string | null };
const userRpc = vi.fn();
const adminRpc = vi.fn();
const row = vi.fn();
const filters = vi.fn();
const storage = {
  createSignedUploadUrl: vi.fn(),
  move: vi.fn(),
  download: vi.fn(),
  remove: vi.fn(),
  createSignedUrl: vi.fn(),
};
const scan = vi.fn();

function query() {
  const builder = {
    select: () => builder,
    eq: (...args: unknown[]) => (filters(...args), builder),
    is: () => builder,
    maybeSingle: row,
  };
  return builder;
}

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ rpc: userRpc, from: query }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({ rpc: adminRpc, storage: { from: () => storage } }),
}));
vi.mock("@/features/auth/session", () => ({
  requireRole: async (role: string) => {
    if (session.role !== role) throw new Error("redirect:elsewhere");
    return { id: BUYER, role };
  },
}));
vi.mock("next/navigation", () => ({
  unstable_rethrow: (error: unknown) => {
    if (error instanceof Error && error.message.startsWith("redirect:")) throw error;
  },
}));
vi.mock("@/features/documents/scanner", async (original) => ({
  ...(await original<typeof import("@/features/documents/scanner")>()),
  getMalwareScanner: () => ({ name: "fixture", scan }),
}));

const { startUploadAction, finishUploadAction } = await import("@/features/documents/actions");
const download = await import(
  "@/app/buyer/orders/[orderId]/documents/[documentId]/route"
);

const bytes = pdf();
const upload = (changes: Record<string, unknown> = {}) => ({
  data: {
    id: UPLOAD,
    status: "awaiting",
    incoming_path: `incoming/${BUYER}/${UPLOAD}`,
    original_filename: "essay.pdf",
    mime_type: "application/pdf",
    size_bytes: bytes.length,
    scan_status: "pending",
    rejection_reason: null,
    ...changes,
  },
  error: null,
});
const stored = (content: Buffer) => ({ data: new Blob([new Uint8Array(content)]), error: null });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  session.role = "buyer";
  row.mockResolvedValue(upload());
  userRpc.mockResolvedValue({
    data: [{ upload_id: UPLOAD, incoming_path: `incoming/${BUYER}/${UPLOAD}` }],
    error: null,
  });
  adminRpc.mockResolvedValue({ data: null, error: null });
  storage.createSignedUploadUrl.mockResolvedValue({
    data: { signedUrl: "https://storage.test/upload?token=t" },
    error: null,
  });
  storage.move.mockResolvedValue({ error: null });
  storage.download.mockResolvedValue(stored(bytes));
  storage.remove.mockResolvedValue({ error: null });
  storage.createSignedUrl.mockResolvedValue({
    data: { signedUrl: "https://storage.test/file?token=t" },
    error: null,
  });
  scan.mockResolvedValue("pending");
});

describe("starting an upload", () => {
  it("registers it for the signed-in buyer and returns a one-time address", async () => {
    await expect(
      startUploadAction({ name: "my/essay.pdf", size: 10 }),
    ).resolves.toMatchObject({ ok: true, data: { uploadId: UPLOAD } });
    expect(userRpc).toHaveBeenCalledWith("register_upload", {
      p_filename: "my_essay.pdf",
      p_mime_type: "application/pdf",
      p_size_bytes: 10,
    });
    // The server chooses where the file goes.
    expect(storage.createSignedUploadUrl).toHaveBeenCalledWith(`incoming/${BUYER}/${UPLOAD}`);
  });

  it.each([
    { name: "virus.exe", size: 10 },
    { name: "essay.pdf", size: 26 * 1024 * 1024 },
    { name: "essay.pdf", size: -1 },
    { name: "essay.pdf", size: 1.5 },
  ])("refuses %o before storing anything", async (file) => {
    await expect(startUploadAction(file)).resolves.toMatchObject({ ok: false });
    expect(userRpc).not.toHaveBeenCalled();
    expect(storage.createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it.each([null, "seller", "admin"])("is not open to %j", async (role) => {
    session.role = role;
    await expect(startUploadAction({ name: "essay.pdf", size: 10 })).rejects.toThrow(
      "redirect:",
    );
    await expect(finishUploadAction(UPLOAD)).rejects.toThrow("redirect:");
    expect(userRpc).not.toHaveBeenCalled();
    expect(storage.move).not.toHaveBeenCalled();
  });
});

describe("finishing an upload", () => {
  const recorded = () => adminRpc.mock.calls[0]![1] as Record<string, unknown>;

  it("moves, hashes and records a good file without calling it clean", async () => {
    await expect(finishUploadAction(UPLOAD)).resolves.toEqual({
      ok: true,
      data: { accepted: true, scanStatus: "pending" },
    });
    expect(storage.move).toHaveBeenCalledWith(
      `incoming/${BUYER}/${UPLOAD}`,
      `vault/${UPLOAD}`,
    );
    expect(recorded()).toMatchObject({
      p_accepted: true,
      p_storage_path: `vault/${UPLOAD}`,
      p_sha256: createHash("sha256").update(bytes).digest("hex"),
      p_scan_status: "pending",
    });
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it("only looks for the signed-in buyer's own upload", async () => {
    row.mockResolvedValue({ data: null, error: null });
    await expect(finishUploadAction(UPLOAD)).resolves.toMatchObject({ ok: false });
    expect(filters).toHaveBeenCalledWith("buyer_id", BUYER);
    expect(storage.move).not.toHaveBeenCalled();
    expect(adminRpc).not.toHaveBeenCalled();
  });

  it.each([
    ["is not the type it claims", Buffer.from("x".repeat(bytes.length))],
    ["differs from the declared size", Buffer.concat([bytes, bytes])],
  ])("rejects and removes a file that %s", async (_, content) => {
    storage.download.mockResolvedValue(stored(content));
    await expect(finishUploadAction(UPLOAD)).resolves.toMatchObject({
      ok: true,
      data: { accepted: false },
    });
    expect(recorded()).toMatchObject({ p_accepted: false });
    expect(recorded().p_storage_path).toBeUndefined();
    expect(storage.remove).toHaveBeenCalledWith([`vault/${UPLOAD}`]);
    expect(scan).not.toHaveBeenCalled();
  });

  it("rejects and removes an infected file", async () => {
    scan.mockResolvedValue("infected");
    await expect(finishUploadAction(UPLOAD)).resolves.toMatchObject({
      data: { accepted: false },
    });
    expect(recorded()).toMatchObject({ p_accepted: false, p_scan_status: "infected" });
    expect(storage.remove).toHaveBeenCalled();
  });

  it("records nothing when the file never arrived", async () => {
    storage.move.mockResolvedValue({ error: new Error("missing") });
    storage.download.mockResolvedValue({ data: null, error: new Error("missing") });
    await expect(finishUploadAction(UPLOAD)).resolves.toMatchObject({ ok: false });
    expect(adminRpc).not.toHaveBeenCalled();
  });

  it("can be retried after the file was already moved", async () => {
    storage.move.mockResolvedValue({ error: new Error("missing") });
    await expect(finishUploadAction(UPLOAD)).resolves.toMatchObject({
      data: { accepted: true },
    });
  });

  it("does not inspect an upload twice", async () => {
    row.mockResolvedValue(upload({ status: "rejected", rejection_reason: "Fixture reason" }));
    await expect(finishUploadAction(UPLOAD)).resolves.toEqual({
      ok: true,
      data: { accepted: false, reason: "Fixture reason" },
    });
    expect(storage.move).not.toHaveBeenCalled();
  });

  it("reports the stored result when another request finished first", async () => {
    row
      .mockResolvedValueOnce(upload())
      .mockResolvedValueOnce(upload({ status: "verified" }));
    adminRpc.mockResolvedValue({ data: null, error: { code: "DC409", message: "Done" } });
    await expect(finishUploadAction(UPLOAD)).resolves.toMatchObject({
      data: { accepted: true },
    });
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it("does not reveal internal errors", async () => {
    adminRpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "secret" } });
    const result = await finishUploadAction(UPLOAD);
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).not.toContain("secret");
  });
});

describe("downloading a document", () => {
  const document = (changes: Record<string, unknown> = {}) => ({
    data: {
      storage_path: `vault/${UPLOAD}`,
      original_filename: "essay.pdf",
      scan_status: "pending",
      orders: { order_number: 1001 },
      ...changes,
    },
    error: null,
  });
  const get = (orderId = ORDER, documentId = UPLOAD) =>
    download.GET(new Request("http://app.test"), {
      params: Promise.resolve({ orderId, documentId }),
    });

  beforeEach(() => row.mockResolvedValue(document()));

  it("redirects the owner to a link lasting one minute, never cached", async () => {
    const response = await get();
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://storage.test/file?token=t");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(storage.createSignedUrl).toHaveBeenCalledWith(`vault/${UPLOAD}`, 60, {
      download: "DC-1001-essay.pdf",
    });
    expect(filters).toHaveBeenCalledWith("uploaded_by", BUYER);
    expect(filters).toHaveBeenCalledWith("order_id", ORDER);
  });

  it("gives nothing for a document that is not the buyer's", async () => {
    row.mockResolvedValue({ data: null, error: null });
    expect((await get()).status).toBe(404);
    expect(storage.createSignedUrl).not.toHaveBeenCalled();
  });

  it("does not look up a malformed address", async () => {
    expect((await get("../etc", UPLOAD)).status).toBe(404);
    expect((await get(ORDER, "1")).status).toBe(404);
    expect(row).not.toHaveBeenCalled();
  });

  it("withholds an infected file", async () => {
    row.mockResolvedValue(document({ scan_status: "infected" }));
    expect((await get()).status).toBe(403);
    expect(storage.createSignedUrl).not.toHaveBeenCalled();
  });

  it("is only for buyers", async () => {
    session.role = "seller";
    await expect(get()).rejects.toThrow("redirect:");
    expect(row).not.toHaveBeenCalled();
  });

  it("says when storage is unavailable", async () => {
    storage.createSignedUrl.mockResolvedValue({ data: null, error: new Error("down") });
    const response = await get();
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("down");
  });
});
