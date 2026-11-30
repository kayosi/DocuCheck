import { describe, expect, it, vi } from "vitest";

import { readPaymentConfig } from "@/features/payments/config";
import type { IncomingResult, PaymentProvider } from "@/features/payments/providers/types";
import {
  checkPendingPayments,
  SYNC_INTERVAL_SECONDS,
  type PaymentStore,
} from "@/features/payments/verification";

const keys = { BINANCE_API_KEY: "fixture-key", BINANCE_API_SECRET: "fixture-secret" };

describe("payment checking settings", () => {
  it("is manual unless asked otherwise", () => {
    expect(readPaymentConfig({})).toEqual({ mode: "manual", credentials: null, problem: null });
    // Keys alone switch nothing on.
    expect(readPaymentConfig(keys).mode).toBe("manual");
  });

  it.each(["assisted", "automatic", " Automatic "])("accepts %j with both keys", (mode) => {
    const config = readPaymentConfig({ ...keys, BINANCE_PAY_VERIFICATION: mode });
    expect(config.mode).toBe(mode.trim().toLowerCase());
    expect(config.credentials).toMatchObject({ apiKey: "fixture-key" });
  });

  it.each([
    { BINANCE_PAY_VERIFICATION: "auto", ...keys },
    { BINANCE_PAY_VERIFICATION: "automatic" },
    { BINANCE_PAY_VERIFICATION: "automatic", BINANCE_API_KEY: "fixture-key" },
    ...[
      "https://api.binance.com.example.org",
      "https://example.org",
      "http://api.binance.com",
      "https://user@api.binance.com",
      "http://localhost.example.org:80",
    ].map((url) => ({
      ...keys,
      BINANCE_PAY_VERIFICATION: "automatic",
      BINANCE_API_BASE_URL: url,
    })),
  ])("falls back to manual for %j, without echoing values", (source) => {
    const config = readPaymentConfig(source);
    expect(config).toMatchObject({ mode: "manual", credentials: null });
    expect(config.problem).toBeTruthy();
    expect(config.problem).not.toMatch(/fixture|example/);
  });

  it.each([
    "https://api.binance.com/",
    "https://api-gcp.binance.com",
    "https://api3.binance.com",
    "http://127.0.0.1:54777",
  ])("accepts the address %s", (url) => {
    const config = readPaymentConfig({
      ...keys,
      BINANCE_PAY_VERIFICATION: "assisted",
      BINANCE_API_BASE_URL: url,
    });
    expect(config.problem).toBeNull();
  });
});

const NOW = new Date("2026-11-29T09:00:00Z");
const ordered = (minutesAgo: number) => new Date(NOW.getTime() - minutesAgo * 60_000);

const record = {
  transactionId: "M_P_0001",
  currency: "USDT",
  amount: "2.32",
  receiver: "123456789",
  paidAt: ordered(1),
  payerName: null,
};

function setup(result: IncomingResult = { ok: true, transactions: [record], complete: true, skipped: 0 }) {
  const calls: string[] = [];
  const store = {
    listPending: vi.fn<PaymentStore["listPending"]>(async () => [
      { id: "new", orderedAt: ordered(10) },
      { id: "old", orderedAt: ordered(60) },
    ]),
    claimSync: vi.fn<PaymentStore["claimSync"]>(async () => true),
    saveRecord: vi.fn<PaymentStore["saveRecord"]>(async () => void calls.push("save")),
    finishSync: vi.fn<PaymentStore["finishSync"]>(async () => void calls.push("finish")),
    verify: vi.fn<PaymentStore["verify"]>(async (id) => {
      calls.push(`verify:${id}`);
      return "released";
    }),
  };
  const provider = {
    id: "binance_pay",
    listIncoming: vi.fn<PaymentProvider["listIncoming"]>(async () => result),
  } as const;
  const run = (mode: "manual" | "assisted" | "automatic" = "automatic") =>
    checkPendingPayments({ mode, provider, store, now: () => NOW });
  return { store, provider, run, calls };
}

describe("checking pending payments", () => {
  it("does nothing in manual mode", async () => {
    const { run, store, provider } = setup();
    await expect(run("manual")).resolves.toMatchObject({ sync: "not_needed", records: 0 });
    expect(store.listPending).not.toHaveBeenCalled();
    expect(provider.listIncoming).not.toHaveBeenCalled();
  });

  it("does not call the provider when nothing is pending", async () => {
    const { run, store, provider } = setup();
    store.listPending.mockResolvedValue([]);
    await run();
    expect(store.claimSync).not.toHaveBeenCalled();
    expect(provider.listIncoming).not.toHaveBeenCalled();
  });

  it("saves records before asking the database to match them", async () => {
    const { run, store, provider, calls } = setup();
    const summary = await run();
    expect(store.claimSync).toHaveBeenCalledWith("binance_pay", SYNC_INTERVAL_SECONDS);
    // From a little before the oldest order to a little after now.
    expect(provider.listIncoming).toHaveBeenCalledWith({
      from: ordered(65),
      to: ordered(-5),
    });
    expect(calls).toEqual(["save", "finish", "verify:new", "verify:old"]);
    expect(summary).toMatchObject({
      sync: "done",
      records: 1,
      errors: 0,
      outcomes: { new: "released", old: "released" },
    });
  });

  it("confirms nothing in assisted mode", async () => {
    const { run, store } = setup();
    await expect(run("assisted")).resolves.toMatchObject({ records: 1, outcomes: {} });
    expect(store.verify).not.toHaveBeenCalled();
  });

  it("respects the shared limit but still matches saved records", async () => {
    const { run, store, provider } = setup();
    store.claimSync.mockResolvedValue(false);
    await expect(run()).resolves.toMatchObject({ sync: "skipped" });
    expect(provider.listIncoming).not.toHaveBeenCalled();
    expect(store.verify).toHaveBeenCalledTimes(2);
  });

  it("records a provider failure and its requested wait", async () => {
    const { run, store } = setup({
      ok: false,
      reason: "rate_limited",
      message: "Binance is limiting requests.",
      retryAfterSeconds: 90,
    });
    store.verify.mockResolvedValue("not_found");
    await expect(run()).resolves.toMatchObject({
      sync: "failed",
      records: 0,
      outcomes: { new: "not_found", old: "not_found" },
    });
    expect(store.saveRecord).not.toHaveBeenCalled();
    expect(store.finishSync).toHaveBeenCalledWith("binance_pay", {
      error: "Binance is limiting requests.",
      retryAfterSeconds: 90,
    });
  });

  it("reports an unexpected error without its details", async () => {
    const { run, store, provider } = setup();
    provider.listIncoming.mockRejectedValue(new Error("secret detail"));
    const summary = await run();
    expect(summary.sync).toBe("failed");
    expect(JSON.stringify(store.finishSync.mock.calls)).not.toContain("secret detail");
  });

  it("says when history was incomplete or entries were ignored", async () => {
    const { run } = setup({ ok: true, transactions: [], complete: false, skipped: 2 });
    await expect(run()).resolves.toMatchObject({
      sync: "partial",
      message: expect.stringContaining("2 incoming entries"),
    });
  });

  it("carries on when one record or one payment fails", async () => {
    const { run, store } = setup();
    store.saveRecord.mockRejectedValue(new Error("fixture"));
    store.verify.mockRejectedValueOnce(new Error("fixture"));
    await expect(run()).resolves.toMatchObject({
      records: 0,
      errors: 2,
      outcomes: { old: "released" },
    });
  });
});
