import { beforeEach, describe, expect, it, vi } from "vitest";

// Who may download a document, and what the link reveals.

const SELLER = "3f0e8c9a-5b1d-4c7e-9a2f-1d6b4e8c0a11";
const ORDER = "b7c6d5e4-f3a2-4b1c-9d8e-7f6a5b4c3d2e";
const FILE = "8a1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

const session = { role: "seller" as string };
const row = vi.fn();
const rpc = vi.fn();
const sign = vi.fn();

function query() {
  const builder = {
    select: () => builder,
    eq: () => builder,
    is: () => builder,
    maybeSingle: row,
  };
  return builder;
}

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ from: query, rpc }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    storage: { from: () => ({ createSignedUrl: sign }) },
  }),
}));
vi.mock("@/features/auth/session", () => ({
  requireRole: async (role: string) => {
    if (session.role !== role) throw new Error("redirect:elsewhere");
    return { id: SELLER, role };
  },
}));

const seller = await import("@/app/seller/jobs/[orderId]/documents/[documentId]/route");
const admin = await import("@/app/admin/orders/[orderId]/documents/[documentId]/route");

const request = new Request("http://app.test");
const context = (orderId = ORDER, documentId = FILE) => ({
  params: Promise.resolve({ orderId, documentId }),
});
/** What seller_job_documents returns while the file is open to the checker. */
const held = {
  document_id: FILE,
  order_number: 1001,
  mime_type: "application/pdf",
  size_bytes: 105,
  storage_path: "vault/fixture",
};
const stored = (changes: object = {}) => ({
  data: {
    storage_path: "orders/fixture",
    mime_type: "application/pdf",
    original_filename: "Jane Buyer thesis.pdf",
    scan_status: "clean",
    orders: { order_number: 1001 },
    ...changes,
  },
  error: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  session.role = "seller";
  row.mockResolvedValue(stored());
  rpc.mockResolvedValue({ data: [held], error: null });
  sign.mockResolvedValue({
    data: { signedUrl: "https://storage.test/file?token=t" },
    error: null,
  });
});

describe("a checker downloading a job's document", () => {
  it("gets a one-minute link named by order", async () => {
    const response = await seller.GET(request, context());
    expect(response.status).toBe(303);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(rpc).toHaveBeenCalledWith("seller_job_documents", { p_order_id: ORDER });
    expect(sign).toHaveBeenCalledWith("vault/fixture", 60, { download: "DC-1001.pdf" });
    expect(row).not.toHaveBeenCalled();
  });

  it("is told nothing about a file they may not have", async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    expect((await seller.GET(request, context())).status).toBe(404);
    expect(sign).not.toHaveBeenCalled();
  });

  it("cannot ask for another file under an order they hold", async () => {
    const other = "0c9b8a7f-6e5d-4c3b-9a2f-1e0d9c8b7a6f";
    expect((await seller.GET(request, context(ORDER, other))).status).toBe(404);
    expect(sign).not.toHaveBeenCalled();
  });

  it("rejects malformed addresses before looking", async () => {
    for (const bad of [context("1", FILE), context(ORDER, "../secret")]) {
      expect((await seller.GET(request, bad)).status).toBe(404);
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(["buyer", "admin"])("is not open to a %s", async (role) => {
    session.role = role;
    await expect(seller.GET(request, context())).rejects.toThrow("redirect:");
    expect(sign).not.toHaveBeenCalled();
  });
});

describe("the administrator downloading a document", () => {
  it("may fetch an unscanned file to scan it, but not an infected one", async () => {
    session.role = "admin";
    row.mockResolvedValue(stored({ scan_status: "pending" }));
    expect((await admin.GET(request, context())).status).toBe(303);
    row.mockResolvedValue(stored({ scan_status: "infected" }));
    expect((await admin.GET(request, context())).status).toBe(403);
    expect(sign).toHaveBeenCalledOnce();
  });

  it.each(["buyer", "seller"])("is not open to a %s", async (role) => {
    session.role = role;
    await expect(admin.GET(request, context())).rejects.toThrow("redirect:");
    expect(row).not.toHaveBeenCalled();
  });
});
