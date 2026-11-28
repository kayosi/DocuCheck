import { beforeEach, describe, expect, it, vi } from "vitest";

const getUser = vi.fn();
const maybeSingle = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));

const { requireRole } = await import("@/features/auth/session");
const { requireActiveChecker } = await import("@/features/sellers/gate");

const profile = (role: string, status = "active") => ({
  data: { id: "user-1", role, status, full_name: "Fixture", phone: null },
  error: null,
});

describe("requireRole", () => {
  beforeEach(() => {
    getUser.mockResolvedValue({
      data: { user: { id: "user-1", email: "a@fixture.test", user_metadata: { role: "admin" } } },
      error: null,
    });
    maybeSingle.mockResolvedValue(profile("buyer"));
  });

  it("returns the viewer for the right role", async () => {
    await expect(requireRole("buyer")).resolves.toMatchObject({ id: "user-1", role: "buyer" });
  });

  it("ignores a role claimed in user metadata", async () => {
    await expect(requireRole("admin")).rejects.toThrow("redirect:/buyer");
  });

  it("redirects when there is no valid session", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: new Error("bad token") });
    await expect(requireRole("buyer")).rejects.toThrow("redirect:/login");
  });

  it("redirects a suspended account", async () => {
    maybeSingle.mockResolvedValue(profile("buyer", "suspended"));
    await expect(requireRole("buyer")).rejects.toThrow("redirect:/account-suspended");
  });

  it("fails closed when the profile cannot be read", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: { code: "XX000", message: "boom" } });
    await expect(requireRole("buyer")).rejects.toMatchObject({ code: "INTERNAL" });
  });
});

describe("requireActiveChecker", () => {
  it.each([
    ["no approval record", null],
    ["a suspended checker", { status: "suspended" }],
  ])("turns away %s", async (_, data) => {
    maybeSingle.mockResolvedValue({ data, error: null });
    await expect(requireActiveChecker("user-1")).rejects.toThrow("redirect:/seller");
  });

  it("admits an active checker", async () => {
    maybeSingle.mockResolvedValue({ data: { status: "active" }, error: null });
    await expect(requireActiveChecker("user-1")).resolves.toEqual({ status: "active" });
  });
});
