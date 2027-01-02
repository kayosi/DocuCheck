import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { proxy } from "@/proxy";

const request = (path: string, cookie?: string) =>
  new NextRequest(`http://localhost:3000${path}`, cookie ? { headers: { cookie } } : undefined);

describe("proxy", () => {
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

  it("lets a request with a session cookie reach the page, which verifies it", async () => {
    const response = await proxy(request("/buyer", "__session=abc"));
    expect(response.headers.get("location")).toBeNull();
  });
});
