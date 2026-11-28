import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { runFormAction } from "@/lib/action";
import { AppError, fromDatabaseError, publicMessageFor, unwrap } from "@/lib/errors";
import { redact } from "@/lib/logger";

describe("errors", () => {
  it("never exposes internal messages", () => {
    expect(publicMessageFor(new Error("password=hunter2"))).not.toContain("hunter2");
    const mapped = fromDatabaseError("insert", {
      code: "23505",
      message: "duplicate key (email)=(a@b.test)",
    });
    expect(mapped.code).toBe("CONFLICT");
    expect(mapped.publicMessage).not.toContain("a@b.test");
  });

  it("shows messages written by our own database functions", () => {
    const mapped = fromDatabaseError("rpc", {
      code: "DC409",
      message: "This checker is already suspended",
    });
    expect(mapped).toMatchObject({
      code: "CONFLICT",
      publicMessage: "This checker is already suspended",
    });
    expect(fromDatabaseError("rpc", { code: "DC403", message: "No" }).code).toBe("FORBIDDEN");
  });

  it("returns data or throws", () => {
    expect(unwrap("read", { data: 1, error: null })).toBe(1);
    expect(() => unwrap("read", { data: null, error: { code: "42501" } })).toThrow(AppError);
  });
});

describe("log redaction", () => {
  it("removes credentials and personal data at any depth", () => {
    expect(
      redact({
        userId: "u1",
        nested: [{ password: "p", accessToken: "t", email: "e", phone: "n", Cookie: "c" }],
      }),
    ).toEqual({
      userId: "u1",
      nested: [
        {
          password: "[redacted]",
          accessToken: "[redacted]",
          email: "[redacted]",
          phone: "[redacted]",
          Cookie: "[redacted]",
        },
      ],
    });
  });
});

describe("runFormAction", () => {
  afterEach(() => vi.restoreAllMocks());

  const schema = z.object({ name: z.string().min(2, "Too short"), password: z.string() });
  const form = (name: string) => {
    const data = new FormData();
    data.set("name", name);
    data.set("password", "secret-value");
    return data;
  };

  it("returns field errors and never echoes a password", async () => {
    const state = await runFormAction({
      name: "test",
      schema,
      formData: form("a"),
      handler: async () => ({ status: "success" }),
    });
    expect(state.fieldErrors?.name).toEqual(["Too short"]);
    expect(state.values).toEqual({ name: "a" });
  });

  it("turns unexpected failures into a safe message", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const state = await runFormAction({
      name: "test",
      schema,
      formData: form("ok"),
      handler: async () => {
        throw new Error("database host 10.0.0.1 refused");
      },
    });
    expect(state.status).toBe("error");
    expect(state.message).not.toContain("10.0.0.1");
  });

  it("lets framework redirects through", async () => {
    const { redirect } = await import("next/navigation");
    await expect(
      runFormAction({
        name: "test",
        schema,
        formData: form("ok"),
        handler: async () => redirect("/login"),
      }),
    ).rejects.toThrow("NEXT_REDIRECT");
  });
});
