// Carries the standing data of a Supabase installation into Firestore: people, checkers,
// the catalogue, prices, rates, payment details, AI plans, pay-later approvals and
// each buyer's website credit. It does NOT carry orders, files, payments, chats, claims,
// earnings history or notifications. Those stay in the Supabase export you keep, and the
// cut-over runbook requires them to be finished and settled first.
//
// Safe to run again: every step skips what already exists, credit uses one idempotency key
// per buyer, and an import is refused while the export shows unfinished business.

import { z } from "zod";

import { AppError } from "@/lib/errors";
import { writeAudit } from "@/lib/store/audit";
import { prepareCreditEntry } from "@/lib/store/ledger";
import type { Doc, Store, Tx } from "@/lib/store/types";

import { adminSavePlan, adminGrantSubscription, ensureAiServices } from "@/features/ai-firebase/core";
import { setExchangeRate, rateText } from "@/features/orders-firebase/catalog-admin";
import type { Deps } from "@/features/orders-firebase/engine";

const uuid = z.string().min(1).max(128);
const iso = z.string().min(10);
const count = z.number().int().min(0);

export const exportSchema = z.object({
  exported_at: iso,
  preflight: z.object({
    unfinished_orders: count, unpaid_pay_later_orders: count, payable_or_held_earnings: count,
    open_claims: count, pending_payments: count, pending_topups: count, open_pay_later_requests: count,
  }),
  users: z.array(z.object({
    id: uuid, email: z.string().email().nullable(), email_confirmed: z.boolean(), phone: z.string().nullable(),
    password_hash: z.string().nullable(), full_name: z.string(), role: z.enum(["buyer", "seller", "admin"]),
    status: z.enum(["active", "suspended"]), created_at: iso,
  })),
  sellers: z.array(z.object({
    user_id: uuid, status: z.enum(["active", "suspended"]), delivery_minutes: z.number().int().nullable(), telegram_chat_id: z.string().nullable(),
    approved_at: iso, suspended_at: iso.nullable(), suspension_reason: z.string().nullable(),
  })),
  service_types: z.array(z.object({ id: uuid, code: z.string(), name: z.string(), description: z.string(), required_report_kinds: z.array(z.string()), is_active: z.boolean() })),
  buyer_prices: z.array(z.object({ id: uuid, service_type_id: uuid, turnaround_minutes: z.number().int(), price_kes_cents: z.number().int() })),
  seller_rates: z.array(z.object({ id: uuid, seller_id: uuid, service_type_id: uuid, rate_kes_cents: z.number().int(), decided_at: iso.nullable() })),
  exchange_rate: z.object({ kes_per_usdt: z.union([z.string(), z.number()]) }).nullable(),
  payment_methods: z.array(z.object({ currency: z.enum(["KES", "USDT"]), name: z.string(), receiver: z.string(), instructions: z.string(), provider: z.enum(["manual", "binance_pay"]) })),
  credit_balances: z.array(z.object({ buyer_id: uuid, balance_kes_cents: z.number().int() })),
  pay_later_approved: z.array(z.object({ buyer_id: uuid })),
  ai_services: z.array(z.object({ code: z.string(), name: z.string(), description: z.string(), provider: z.string(), model: z.string(), system_prompt: z.string(), input_cost_usd_per_mtok: z.number().nullable().optional(), output_cost_usd_per_mtok: z.number().nullable().optional() })),
  ai_plans: z.array(z.object({ code: z.string(), name: z.string(), description: z.string(), price_kes_cents: z.number().int(), duration_days: z.number().int(), active: z.boolean(), services: z.array(z.object({ code: z.string(), quota: z.number().int() })) })),
  ai_active_subscriptions: z.array(z.object({ buyer_id: uuid, plan_code: z.string(), ends_at: iso })),
});
export type SupabaseExport = z.infer<typeof exportSchema>;

export const BLOCKER_LABELS: Record<keyof SupabaseExport["preflight"], string> = {
  unfinished_orders: "orders that are not completed or cancelled",
  unpaid_pay_later_orders: "pay-later orders not yet paid",
  payable_or_held_earnings: "checker earnings not yet paid out",
  open_claims: "claims still open",
  pending_payments: "payments waiting to be checked",
  pending_topups: "credit top-ups waiting to be checked",
  open_pay_later_requests: "pay-later requests waiting for a decision",
};

export function blockers(data: SupabaseExport): string[] {
  return (Object.keys(BLOCKER_LABELS) as (keyof typeof BLOCKER_LABELS)[])
    .filter((k) => data.preflight[k] > 0)
    .map((k) => `${data.preflight[k]} ${BLOCKER_LABELS[k]}`);
}

/** The sign-in side of the import, so it can be tested without Firebase Authentication. */
export type AuthPort = {
  /** Uids that already exist in Firebase Authentication. */
  existing(uids: string[]): Promise<Set<string>>;
  /** Email addresses already used by a different uid. */
  emailTaken(email: string, uid: string): Promise<boolean>;
  importBatch(users: AuthRecord[]): Promise<{ failed: { uid: string; reason: string }[] }>;
};
export type AuthRecord = { uid: string; email: string | null; emailVerified: boolean; phone: string | null; passwordHash: string | null; displayName: string; role: "buyer" | "seller" | "admin"; disabled: boolean };

export type ImportResult = { dryRun: boolean; counts: Record<string, number>; skipped: string[]; blockers: string[] };

const CHUNK = 100;
async function createMissing(store: Store, docs: { path: string; data: Doc }[]): Promise<number> {
  let created = 0;
  for (let i = 0; i < docs.length; i += CHUNK) {
    const part = docs.slice(i, i + CHUNK);
    created += await store.transaction(async (tx: Tx) => {
      const present = await Promise.all(part.map((d) => tx.get(d.path)));
      let n = 0;
      part.forEach((d, j) => {
        if (present[j]) return;
        tx.create(d.path, d.data);
        n += 1;
      });
      return n;
    });
  }
  return created;
}

export async function runImport(
  deps: Deps & { auth: AuthPort },
  input: { adminId: string; data: unknown; apply: boolean },
): Promise<ImportResult> {
  const parsed = exportSchema.safeParse(input.data);
  if (!parsed.success) {
    throw new AppError("VALIDATION", `The export file is not in the expected format (${parsed.error.issues[0]?.path.join(".") || "root"}: ${parsed.error.issues[0]?.message ?? "invalid"}).`);
  }
  const data = parsed.data;
  const stop = blockers(data);
  const at = deps.now().toISOString();
  // Administrators are recreated on the new system (sign up, then the make-admin script).
  const people = data.users.filter((u) => u.role !== "admin");
  const ids = new Set(people.map((u) => u.id));
  const skipped: string[] = [];
  const counts: Record<string, number> = {
    people: people.length, checkers: data.sellers.filter((s) => ids.has(s.user_id)).length, check_types: data.service_types.length,
    buyer_prices: data.buyer_prices.length, checker_rates: data.seller_rates.length, payment_methods: data.payment_methods.length,
    credit_balances: data.credit_balances.filter((c) => ids.has(c.buyer_id) && c.balance_kes_cents > 0).length, pay_later_approvals: data.pay_later_approved.filter((p) => ids.has(p.buyer_id)).length,
    ai_plans: data.ai_plans.length, ai_subscriptions: data.ai_active_subscriptions.filter((s) => ids.has(s.buyer_id)).length,
  };
  // Phone sign-in is not built on Firebase, so these people could not get in.
  const phoneOnly = people.filter((u) => !u.email).length;
  const warnings = phoneOnly > 0 ? [`${phoneOnly} account(s) have no email address and signed in by phone. They cannot sign in on Firebase until phone sign-in is built.`] : [];
  if (!input.apply) return { dryRun: true, counts, skipped: [...warnings, ...skipped], blockers: stop };
  if (stop.length > 0) throw new AppError("CONFLICT", `Finish these first: ${stop.join("; ")}.`);
  if (!(await deps.store.get(`users/${input.adminId}`))) throw new AppError("FORBIDDEN");

  // 1. Sign-in accounts, keeping each person's id and password.
  const have = await deps.auth.existing(people.map((u) => u.id));
  const fresh: AuthRecord[] = [];
  for (const u of people) {
    if (have.has(u.id)) continue;
    if (u.email && (await deps.auth.emailTaken(u.email, u.id))) { skipped.push(`${u.email}: that address already has a different account`); ids.delete(u.id); continue; }
    fresh.push({ uid: u.id, email: u.email, emailVerified: u.email_confirmed, phone: u.phone, passwordHash: u.password_hash, displayName: u.full_name, role: u.role, disabled: u.status !== "active" });
  }
  for (let i = 0; i < fresh.length; i += 500) {
    const { failed } = await deps.auth.importBatch(fresh.slice(i, i + 500));
    for (const f of failed) { skipped.push(`${f.uid}: ${f.reason}`); ids.delete(f.uid); }
  }
  counts.accounts_created = fresh.length - skipped.length;

  // 2. Profiles and checkers.
  counts.profiles_created = await createMissing(deps.store, data.users.filter((u) => ids.has(u.id)).map((u) => ({
    path: `users/${u.id}`, data: { role: u.role, status: u.status, fullName: u.full_name, email: u.email, phone: u.phone, createdAt: u.created_at, updatedAt: at, importedAt: at },
  })));
  counts.checkers_created = await createMissing(deps.store, data.sellers.filter((s) => ids.has(s.user_id)).map((s) => ({
    path: `sellers/${s.user_id}`, data: { status: s.status, deliveryMinutes: s.delivery_minutes, telegramChatId: s.telegram_chat_id, approvedBy: input.adminId, approvedAt: s.approved_at, suspendedAt: s.suspended_at, suspensionReason: s.suspension_reason, createdAt: s.approved_at },
  })));

  // 3. The catalogue, with the same ids so nothing needs translating.
  counts.check_types_created = await createMissing(deps.store, data.service_types.map((t) => ({
    path: `serviceTypes/${t.id}`, data: { code: t.code, name: t.name, description: t.description, requiredReportKinds: t.required_report_kinds, isActive: t.is_active, createdAt: at },
  })));
  const types = new Set(data.service_types.filter((t) => t.is_active).map((t) => t.id));
  counts.buyer_prices_created = await createMissing(deps.store, data.buyer_prices.filter((p) => types.has(p.service_type_id)).map((p) => ({
    path: `buyerPrices/${p.id}`, data: { serviceTypeId: p.service_type_id, turnaroundMinutes: p.turnaround_minutes, priceKesCents: p.price_kes_cents, retired: false, retiredAt: null, createdBy: input.adminId, createdAt: at },
  })));
  counts.checker_rates_created = await createMissing(deps.store, data.seller_rates.filter((r) => ids.has(r.seller_id) && types.has(r.service_type_id)).map((r) => ({
    path: `sellerRates/${r.id}`, data: { sellerId: r.seller_id, serviceTypeId: r.service_type_id, rateKesCents: r.rate_kes_cents, status: "approved", decidedBy: input.adminId, decidedAt: r.decided_at ?? at, decisionNote: "Carried over from the previous system", createdAt: r.decided_at ?? at },
  })));

  // 4. Exchange rate and payment details (only where none exist yet).
  if (data.exchange_rate && !(await deps.store.get("settings/exchangeRate"))) {
    await setExchangeRate(deps, { adminId: input.adminId, kesPerUsdt: Number(rateText(Number(data.exchange_rate.kes_per_usdt))) });
    counts.exchange_rate_set = 1;
  }
  let methods = 0;
  for (const m of data.payment_methods) {
    const live = await deps.store.query({ collection: "paymentMethods", where: [["currency", m.currency], ["retired", false]], limit: 1 });
    if (live.length > 0) continue;
    await deps.store.transaction(async (tx) => {
      tx.create(`paymentMethods/${crypto.randomUUID()}`, { currency: m.currency, name: m.name, receiver: m.receiver, instructions: m.instructions, provider: m.provider, retired: false, retiredAt: null, createdBy: input.adminId, createdAt: at });
    });
    methods += 1;
  }
  counts.payment_methods_created = methods;
  // Bookings stay closed until the administrator has checked the new site.
  if (!(await deps.store.get("settings/marketplace"))) {
    await deps.store.transaction(async (tx) => tx.create("settings/marketplace", { bookingOpen: false, updatedAt: at, updatedBy: input.adminId }));
  }

  // 5. AI services (switched off) and plans, and plans people still have.
  await ensureAiServices(deps);
  const builtIn = new Set((await deps.store.query({ collection: "aiServices" })).map((r) => r.path.split("/")[1]!));
  for (const s of data.ai_services.filter((x) => builtIn.has(x.code))) {
    await deps.store.transaction(async (tx) => {
      tx.update(`aiServices/${s.code}`, { name: s.name, description: s.description, provider: s.provider === "openai" ? "openai" : "anthropic", model: s.model, systemPrompt: s.system_prompt, enabled: false, inputCostUsdPerMtok: s.input_cost_usd_per_mtok ?? null, outputCostUsdPerMtok: s.output_cost_usd_per_mtok ?? null, updatedAt: at });
    });
  }
  let plans = 0;
  const planIds = new Map<string, string>();
  for (const p of data.ai_plans) {
    try {
      planIds.set(p.code, await adminSavePlan(deps, { adminId: input.adminId, code: p.code, name: p.name, description: p.description, priceKesCents: p.price_kes_cents, durationDays: p.duration_days, active: p.active, services: p.services }));
      plans += 1;
    } catch (error) {
      if (!(error instanceof AppError) || !/already exists/i.test(error.message)) throw error;
      const found = (await deps.store.query({ collection: "aiPlans", where: [["code", p.code.toLowerCase()]], limit: 1 }))[0];
      if (found) planIds.set(p.code, found.path.split("/")[1]!);
    }
  }
  counts.ai_plans_created = plans;
  let carried = 0;
  for (const s of data.ai_active_subscriptions) {
    const planId = planIds.get(s.plan_code);
    const left = Math.ceil((new Date(s.ends_at).getTime() - Date.parse(at)) / 86_400_000);
    if (!planId || !ids.has(s.buyer_id) || left < 1) continue;
    const already = await deps.store.query({ collection: "subscriptions", where: [["buyerId", s.buyer_id], ["planId", planId], ["note", CARRIED]], limit: 1 });
    if (already.length > 0) continue;
    await adminGrantSubscription(deps, { adminId: input.adminId, buyerId: s.buyer_id, planId, note: CARRIED, days: Math.min(left, 366) });
    carried += 1;
  }
  counts.ai_subscriptions_carried = carried;

  // 6. Pay-later approvals.
  counts.pay_later_created = await createMissing(deps.store, data.pay_later_approved.filter((p) => ids.has(p.buyer_id)).map((p) => ({
    path: `payLaterAccounts/${p.buyer_id}`, data: { createdAt: at, status: "approved", statusReason: "Carried over from the previous system", approvedBy: input.adminId, approvedAt: at },
  })));

  // 7. Website credit, as one audited opening entry per buyer. A repeat posts nothing.
  let credited = 0;
  for (const c of data.credit_balances.filter((x) => ids.has(x.buyer_id) && x.balance_kes_cents > 0)) {
    const done = await deps.store.transaction(async (tx) => {
      const entry = await prepareCreditEntry(tx, { buyerId: c.buyer_id, amountKesCents: c.balance_kes_cents, entryType: "admin_adjustment", note: OPENING_NOTE, idempotencyKey: `opening-balance:${c.buyer_id}`, createdBy: input.adminId, at });
      if (entry.replay) return false;
      entry.apply();
      return true;
    });
    if (done) credited += 1;
  }
  counts.credit_balances_posted = credited;

  await deps.store.transaction(async (tx) => {
    writeAudit(tx, { actorId: input.adminId, action: "migration.imported", entityType: "migration", entityId: data.exported_at, details: { ...Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, v])), skipped: skipped.length }, at });
  });
  return { dryRun: false, counts, skipped: [...warnings, ...skipped], blockers: [] };
}

export const OPENING_NOTE = "Opening balance carried over from the previous system";
const CARRIED = "Carried over from the previous system";
