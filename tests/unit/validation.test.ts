import { describe, expect, it } from "vitest";

import { profileSchema } from "@/features/account/schemas";
import {
  passwordChangeSchema,
  passwordUpdateSchema,
  signInSchema,
  signUpSchema,
} from "@/features/auth/schemas";
import { formValues, validate } from "@/lib/validation";

describe("validation", () => {
  it("normalises sign-up input and drops unknown fields", () => {
    const result = validate(signUpSchema(false), {
      fullName: "  Fixture Person ",
      identifier: " Person@Fixture.TEST ",
      password: "abcdefgh12",
      role: "admin",
    });
    expect(result).toEqual({
      ok: true,
      data: {
        fullName: "Fixture Person",
        identifier: { email: "person@fixture.test" },
        password: "abcdefgh12",
      },
    });
  });

  it.each(["short1", "onlyletterslong", "1234567890", `a1${"é".repeat(40)}`])(
    "rejects the weak or oversized password %j",
    (password) => {
      const result = validate(signUpSchema(false), {
        fullName: "Fixture",
        identifier: "a@fixture.test",
        password,
      });
      expect(result.ok).toBe(false);
    },
  );

  it("requires matching passwords", () => {
    const result = validate(passwordUpdateSchema, {
      password: "abcdefgh12",
      confirmPassword: "abcdefgh13",
    });
    expect(result).toMatchObject({
      ok: false,
      fieldErrors: { confirmPassword: ["The passwords do not match"] },
    });
  });

  it.each([
    ["0712 345 678", "+254712345678"],
    ["0112345678", "+254112345678"],
    ["+254 712-345-678", "+254712345678"],
    ["", null],
    [undefined, null],
  ])("accepts the phone number %j", (phone, expected) => {
    const result = validate(profileSchema, { fullName: "Fixture", phone });
    expect(result).toMatchObject({ ok: true, data: { phone: expected } });
  });

  it("rejects an unusable phone number", () => {
    expect(validate(profileSchema, { fullName: "Fixture", phone: "12345" }).ok).toBe(false);
  });

  it("accepts a phone number as a sign-in name only when enabled", () => {
    const input = { identifier: "0712 345 678", password: "abcdefgh12" };
    expect(validate(signInSchema(false), input).ok).toBe(false);
    expect(validate(signInSchema(true), input)).toMatchObject({
      ok: true,
      data: { identifier: { phone: "+254712345678" } },
    });
    expect(validate(signInSchema(true), { ...input, identifier: "not-a-login" }).ok).toBe(false);
  });

  it("requires a different new password", () => {
    const result = validate(passwordChangeSchema, {
      currentPassword: "abcdefgh12",
      password: "abcdefgh12",
      confirmPassword: "abcdefgh12",
    });
    expect(result).toMatchObject({ ok: false, fieldErrors: { password: expect.any(Array) } });
  });

  it("reads only string form fields", () => {
    const form = new FormData();
    form.set("email", "a@fixture.test");
    form.set("file", new Blob(["x"]));
    form.set("$ACTION_ID", "internal");
    expect(formValues(form)).toEqual({ email: "a@fixture.test" });
  });
});
