import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { classifyStorageError } from "@/lib/storage";

describe("classifyStorageError", () => {
  it("recognises a bucket that was never created", () => {
    expect(classifyStorageError({ message: "Bucket not found", status: 404 })).toBe("missing_bucket");
  });
  it("recognises a refused or wrong service key", () => {
    expect(classifyStorageError({ message: "Invalid Compact JWS", status: 400 })).toBe("bad_key");
    expect(classifyStorageError({ message: "Unauthorized", status: 401 })).toBe("bad_key");
    expect(classifyStorageError({ message: "new row violates", statusCode: "403" })).toBe("bad_key");
  });
  it("treats anything else as unreachable", () => {
    expect(classifyStorageError(new Error("fetch failed"))).toBe("unreachable");
    expect(classifyStorageError(null)).toBe("unreachable");
  });
});
