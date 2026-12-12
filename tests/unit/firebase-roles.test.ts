import { describe, expect, it } from "vitest";

import { roleFromClaims } from "@/lib/firebase/roles";

describe("roleFromClaims", () => {
  it("accepts only the three known roles", () => {
    expect(roleFromClaims({ role: "buyer" })).toBe("buyer");
    expect(roleFromClaims({ role: "seller" })).toBe("seller");
    expect(roleFromClaims({ role: "admin" })).toBe("admin");
  });
  it("treats anything else as no role", () => {
    for (const claims of [undefined, null, {}, { role: "ADMIN" }, { role: "root" }, { role: 1 }, { role: ["admin"] }]) {
      expect(roleFromClaims(claims as never)).toBeNull();
    }
  });
});
