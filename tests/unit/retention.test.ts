import { describe, expect, it } from "vitest";

import { DEFAULT_RETENTION_DAYS, parseRetentionDays } from "@/features/jobs/retention";

describe("parseRetentionDays", () => {
  it("defaults when unset or blank", () => {
    expect(parseRetentionDays(undefined)).toEqual({ days: DEFAULT_RETENTION_DAYS });
    expect(parseRetentionDays("  ")).toEqual({ days: DEFAULT_RETENTION_DAYS });
  });
  it("reads whole days, and 0 to keep files", () => {
    expect(parseRetentionDays("30")).toEqual({ days: 30 });
    expect(parseRetentionDays("0")).toEqual({ days: 0 });
  });
  it("refuses values that could destroy files by mistake", () => {
    for (const bad of ["abc", "-5", "1.5", "3", "6", "99999", "30 days", "1e2"]) {
      expect(parseRetentionDays(bad), bad).toHaveProperty("error");
    }
  });
});
