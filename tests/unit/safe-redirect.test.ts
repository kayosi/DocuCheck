import { describe, expect, it } from "vitest";

import { safeRedirectPath } from "@/lib/safe-redirect";

describe("safeRedirectPath", () => {
  it("keeps same-site paths", () => {
    expect(safeRedirectPath("/buyer/orders?page=2#top")).toBe("/buyer/orders?page=2#top");
  });

  it.each([
    "https://evil.test",
    "//evil.test",
    "/\\evil.test",
    "/\t/evil.test",
    "/\n/evil.test",
    "/a/..//evil.test",
    "javascript:alert(1)",
    "buyer",
    "",
    undefined,
    ["/buyer"],
    `/${"a".repeat(600)}`,
  ])("rejects %j", (candidate) => {
    expect(safeRedirectPath(candidate)).toBeNull();
  });
});
