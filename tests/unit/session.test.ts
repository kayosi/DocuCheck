import { beforeEach, describe, expect, it, vi } from "vitest";

const currentAccount = vi.fn();
const getSellerProfile = vi.fn();

vi.mock("@/lib/firebase/session", () => ({ currentAccount }));
vi.mock("@/features/sellers/queries", () => ({ getSellerProfile }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache: <T,>(fn: T) => fn,
}));

const { requireRole } = await import("@/features/auth/session");
const { requireActiveChecker } = await import("@/features/sellers/gate");

const account = (role: string, status = "active") => ({
  uid: "user-1",
  email: "a@fixture.test",
  role,
  status,
  fullName: "Fixture",
  phone: null,
});

describe("requireRole", () => {
  beforeEach(() => {
    currentAccount.mockReset();
    currentAccount.mockResolvedValue(account("buyer"));
  });

  it("returns the viewer for the right role", async () => {
    await expect(requireRole("buyer")).resolves.toMatchObject({ id: "user-1", role: "buyer" });
  });

  it("does not let a buyer into the admin area", async () => {
    await expect(requireRole("admin")).rejects.toThrow("redirect:/buyer");
  });

  it("redirects when there is no valid session", async () => {
    currentAccount.mockResolvedValue(null);
    await expect(requireRole("buyer")).rejects.toThrow("redirect:/login");
  });

  it("redirects a suspended account", async () => {
    currentAccount.mockResolvedValue(account("buyer", "suspended"));
    await expect(requireRole("buyer")).rejects.toThrow("redirect:/account-suspended");
  });

  it("fails closed when the session cannot be read", async () => {
    currentAccount.mockRejectedValue(new Error("boom"));
    await expect(requireRole("buyer")).rejects.toThrow("boom");
  });
});

describe("requireActiveChecker", () => {
  it.each([
    ["no approval record", null],
    ["a suspended checker", { status: "suspended" }],
  ])("turns away %s", async (_, profile) => {
    getSellerProfile.mockResolvedValue(profile);
    await expect(requireActiveChecker("user-1")).rejects.toThrow("redirect:/seller");
  });

  it("admits an active checker", async () => {
    getSellerProfile.mockResolvedValue({ status: "active" });
    await expect(requireActiveChecker("user-1")).resolves.toEqual({ status: "active" });
  });
});
