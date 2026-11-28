import { describe, expect, it } from "vitest";

import { formatKes, formatUsdt, kesCentsToUsdt } from "@/lib/money";

describe("money", () => {
  it("formats KES from cents", () => {
    expect(formatKes(30050).replace(/\s/g, " ")).toMatch(/^Ksh 300\.50$/);
  });

  it("formats USDT with at least two decimals", () => {
    expect(formatUsdt(2.5)).toBe("2.50 USDT");
  });

  it("rounds USDT up, so the platform is never underpaid", () => {
    expect(kesCentsToUsdt(30000, "129.5")).toBe("2.32");
    expect(kesCentsToUsdt(12950, "129.5000")).toBe("1.00");
    expect(kesCentsToUsdt(12951, "129.5")).toBe("1.01");
    expect(kesCentsToUsdt(0, "129.5")).toBe("0.00");
  });

  it("rejects values that would lose precision", () => {
    expect(() => kesCentsToUsdt(1.5, "129.5")).toThrow(RangeError);
    expect(() => kesCentsToUsdt(100, "129.50001")).toThrow(RangeError);
    expect(() => kesCentsToUsdt(100, "0")).toThrow(RangeError);
    expect(() => formatKes(0.1)).toThrow(RangeError);
  });
});
