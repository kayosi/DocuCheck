import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refreshSession = vi.fn();
vi.mock("@/lib/supabase/proxy", () => ({ refreshSession }));

const { proxy } = await import("@/proxy");

const request = (path: string) => new NextRequest(`http://localhost:3000${path}`);

describe("proxy", () => {
  beforeEach(() => {
    refreshSession.mockResolvedValue({ response: NextResponse.next(), isSignedIn: false });
  });

  it("redirects signed-out visitors and remembers where they were going", async () => {
    const response = await proxy(request("/admin/audit?x=1"));
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/admin/audit?x=1");
  });

  it("lets public pages through", async () => {
    const response = await proxy(request("/login"));
    expect(response.headers.get("location")).toBeNull();
  });

  it("fails closed when the session cannot be checked", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    refreshSession.mockRejectedValue(new Error("not configured"));
    const response = await proxy(request("/buyer"));
    expect(response.status).toBe(503);
  });
});
