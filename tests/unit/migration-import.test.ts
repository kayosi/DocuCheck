import { beforeEach, describe, expect, it } from "vitest";

import { blockers, runImport, type AuthPort, type AuthRecord, type SupabaseExport } from "@/lib/migration/import";
import { MemoryStore } from "@/lib/store/memory";

const NOW = new Date("2026-12-30T10:00:00Z");
let store: MemoryStore;
let imported: AuthRecord[];
let accounts: Map<string, string | null>;
let rejectUid: string | null;
const auth: AuthPort = {
  existing: async (uids) => new Set(uids.filter((u) => accounts.has(u))),
  emailTaken: async (email, uid) => [...accounts].some(([id, e]) => e === email && id !== uid),
  importBatch: async (users) => {
    imported.push(...users);
    users.forEach((u) => accounts.set(u.uid, u.email));
    return { failed: users.filter((u) => u.uid === rejectUid).map((u) => ({ uid: u.uid, reason: "bad phone number" })) };
  },
};
const deps = () => ({ store, now: () => NOW, auth });
const exportFile = (): SupabaseExport => ({
  exported_at: "2026-12-30T09:00:00Z",
  preflight: { unfinished_orders: 0, unpaid_pay_later_orders: 0, payable_or_held_earnings: 0, open_claims: 0, pending_payments: 0, pending_topups: 0, open_pay_later_requests: 0 },
  users: [
    { id: "admin-old", email: "boss@example.com", email_confirmed: true, phone: null, password_hash: "$2a$10$x", full_name: "Old Admin", role: "admin", status: "active", created_at: "2026-01-01T00:00:00Z" },
    { id: "b1", email: "bea@example.com", email_confirmed: true, phone: null, password_hash: "$2a$10$abc", full_name: "Bea Buyer", role: "buyer", status: "active", created_at: "2026-02-01T00:00:00Z" },
    { id: "b2", email: "ben@example.com", email_confirmed: false, phone: "+254700000002", password_hash: null, full_name: "Ben Buyer", role: "buyer", status: "suspended", created_at: "2026-02-02T00:00:00Z" },
    { id: "s1", email: "sam@example.com", email_confirmed: true, phone: null, password_hash: "$2a$10$def", full_name: "Sam Checker", role: "seller", status: "active", created_at: "2026-02-03T00:00:00Z" },
  ],
  sellers: [{ user_id: "s1", status: "active", delivery_minutes: 60, telegram_chat_id: "777", approved_at: "2026-02-04T00:00:00Z", suspended_at: null, suspension_reason: null }],
  service_types: [{ id: "t1", code: "plagiarism", name: "Plagiarism", description: "", required_report_kinds: ["plagiarism"], is_active: true }, { id: "t2", code: "old", name: "Old", description: "", required_report_kinds: ["ai"], is_active: false }],
  buyer_prices: [{ id: "p1", service_type_id: "t1", turnaround_minutes: 60, price_kes_cents: 20000 }, { id: "p2", service_type_id: "t2", turnaround_minutes: 60, price_kes_cents: 9000 }],
  seller_rates: [{ id: "r1", seller_id: "s1", service_type_id: "t1", rate_kes_cents: 8000, decided_at: "2026-02-05T00:00:00Z" }],
  exchange_rate: { kes_per_usdt: "129.5000" },
  payment_methods: [{ currency: "KES", name: "M-Pesa", receiver: "0700000000", instructions: "Pay to this number", provider: "manual" }],
  credit_balances: [{ buyer_id: "b1", balance_kes_cents: 25000 }, { buyer_id: "admin-old", balance_kes_cents: 100 }],
  pay_later_approved: [{ buyer_id: "b1" }],
  ai_services: [{ code: "assistant", name: "AI assistant", description: "Ask", provider: "openai", model: "m1", system_prompt: "You are a careful assistant.", input_cost_usd_per_mtok: 3, output_cost_usd_per_mtok: 15 }],
  ai_plans: [{ code: "monthly", name: "Monthly", description: "", price_kes_cents: 50000, duration_days: 30, active: true, services: [{ code: "assistant", quota: 100 }] }],
  ai_active_subscriptions: [{ buyer_id: "b1", plan_code: "monthly", ends_at: "2027-01-09T10:00:00Z" }],
});

beforeEach(async () => {
  store = new MemoryStore(); imported = []; accounts = new Map(); rejectUid = null;
  await store.transaction(async (tx) => tx.create("users/new-admin", { role: "admin", status: "active", fullName: "New Admin" }));
});
const run = (apply: boolean, data: unknown = exportFile()) => runImport(deps(), { adminId: "new-admin", data, apply });

describe("checking the file", () => {
  it("writes nothing on a check and reports what it would carry over, without the old administrator", async () => {
    const r = await run(false);
    expect(r).toMatchObject({ dryRun: true, blockers: [], counts: { people: 3, checkers: 1, check_types: 2, credit_balances: 1 } });
    expect(imported).toEqual([]);
    expect(await store.get("users/b1")).toBeNull();
  });
  it("lists unfinished business and refuses to import while any is left", async () => {
    const data = exportFile();
    data.preflight.unfinished_orders = 2; data.preflight.payable_or_held_earnings = 1;
    expect(blockers(data)).toEqual(["2 orders that are not completed or cancelled", "1 checker earnings not yet paid out"]);
    expect((await run(false, data)).blockers).toHaveLength(2);
    await expect(run(true, data)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(imported).toEqual([]);
  });
  it("refuses a file in the wrong shape with a plain message", async () => {
    await expect(run(false, { hello: 1 })).rejects.toThrow(/not in the expected format/);
    await expect(run(true, { ...exportFile(), users: "x" })).rejects.toMatchObject({ code: "VALIDATION" });
  });
});

describe("importing", () => {
  it("keeps ids and passwords, creates profiles, checkers, catalogue, rates and the rest", async () => {
    const r = await run(true);
    expect(r.dryRun).toBe(false);
    expect(imported.map((u) => u.uid)).toEqual(["b1", "b2", "s1"]);
    expect(imported[0]).toMatchObject({ passwordHash: "$2a$10$abc", emailVerified: true, role: "buyer", disabled: false });
    expect(imported[1]).toMatchObject({ passwordHash: null, emailVerified: false, disabled: true, phone: "+254700000002" });
    expect(await store.get("users/s1")).toMatchObject({ role: "seller", fullName: "Sam Checker", email: "sam@example.com" });
    expect(await store.get("users/admin-old")).toBeNull();
    expect(await store.get("sellers/s1")).toMatchObject({ status: "active", deliveryMinutes: 60, telegramChatId: "777" });
    expect(await store.get("serviceTypes/t1")).toMatchObject({ name: "Plagiarism", requiredReportKinds: ["plagiarism"], isActive: true });
    expect(await store.get("buyerPrices/p1")).toMatchObject({ priceKesCents: 20000, retired: false });
    expect(await store.get("buyerPrices/p2")).toBeNull();
    expect(await store.get("sellerRates/r1")).toMatchObject({ status: "approved", rateKesCents: 8000, sellerId: "s1" });
    expect(await store.get("settings/exchangeRate")).toMatchObject({ kesPerUsdt: "129.5000" });
    expect((await store.query({ collection: "paymentMethods", where: [["retired", false]] })).map((m) => m.data.name)).toEqual(["M-Pesa"]);
    expect(await store.get("settings/marketplace")).toMatchObject({ bookingOpen: false });
    expect(await store.get("payLaterAccounts/b1")).toMatchObject({ status: "approved" });
    expect(await store.get("aiServices/assistant")).toMatchObject({ provider: "openai", model: "m1", enabled: false, inputCostUsdPerMtok: 3 });
    expect((await store.query({ collection: "aiPlans" })).map((p) => p.data.code)).toEqual(["monthly"]);
    expect(await store.query({ collection: "subscriptions", where: [["buyerId", "b1"]] })).toHaveLength(1);
    expect((await store.query({ collection: "auditLogs", where: [["action", "migration.imported"]] })).length).toBe(1);
  });
  it("posts each buyer's credit once, as an audited opening entry, and not for people it did not import", async () => {
    await run(true);
    expect(await store.get("creditBalances/b1")).toMatchObject({ balanceKesCents: 25000 });
    expect(await store.get("creditBalances/admin-old")).toBeNull();
    const entry = (await store.query({ collection: "creditLedger", where: [["buyerId", "b1"]] }))[0]!.data;
    expect(entry).toMatchObject({ entryType: "admin_adjustment", amountKesCents: 25000, createdBy: "new-admin" });
    expect((await store.query({ collection: "journal", where: [["event", "credit_adjusted"]] })).length).toBe(1);
  });
  it("is safe to run again: nothing doubles", async () => {
    await run(true);
    imported = [];
    const again = await run(true);
    expect(imported).toEqual([]);
    expect(again.counts).toMatchObject({ credit_balances_posted: 0, ai_subscriptions_carried: 0, profiles_created: 0, check_types_created: 0 });
    expect(await store.get("creditBalances/b1")).toMatchObject({ balanceKesCents: 25000 });
    expect(await store.query({ collection: "subscriptions" })).toHaveLength(1);
    expect(await store.query({ collection: "paymentMethods" })).toHaveLength(1);
    expect(await store.query({ collection: "aiPlans" })).toHaveLength(1);
  });
  it("skips a person whose address already belongs to another account, or whom sign-in rejects, and carries nothing for them", async () => {
    accounts.set("someone-else", "bea@example.com");
    rejectUid = "b2";
    const r = await run(true);
    expect(r.skipped.join(" ")).toMatch(/bea@example.com: that address already has a different account/);
    expect(r.skipped.join(" ")).toMatch(/b2: bad phone number/);
    expect(await store.get("users/b1")).toBeNull();
    expect(await store.get("users/b2")).toBeNull();
    expect(await store.get("users/s1")).not.toBeNull();
    expect(await store.get("creditBalances/b1")).toBeNull();
    expect(await store.get("payLaterAccounts/b1")).toBeNull();
  });
  it("leaves existing prices, rate and payment details alone", async () => {
    await store.transaction(async (tx) => {
      tx.create("settings/exchangeRate", { id: 1, kesPerUsdt: "140.0000", createdAt: NOW.toISOString() });
      tx.create("paymentMethods/m0", { currency: "KES", name: "Existing", receiver: "0711111111", retired: false });
    });
    await run(true);
    expect(await store.get("settings/exchangeRate")).toMatchObject({ kesPerUsdt: "140.0000" });
    expect((await store.query({ collection: "paymentMethods" })).map((m) => m.data.name)).toEqual(["Existing"]);
  });
  it("needs the importing administrator to exist", async () => {
    await expect(runImport(deps(), { adminId: "nobody", data: exportFile(), apply: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("warns about people who can only sign in by phone", async () => {
    const data = exportFile();
    data.users.push({ id: "p1", email: null, email_confirmed: false, phone: "+254711111111", password_hash: "$2a$10$zzz", full_name: "Phone Only", role: "buyer", status: "active", created_at: "2026-02-04T00:00:00Z" });
    const dry = await run(false, data);
    expect(dry.skipped.some((m) => /1 account\(s\) have no email address/.test(m))).toBe(true);
  });
});
