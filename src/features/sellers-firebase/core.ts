// Checker onboarding on the Store (Firestore in production): applications, approval,
// rates, delivery time, suspension. Port of submit_seller_application,
// withdraw_seller_application, review_seller_application, propose_seller_rate,
// set_delivery_time, decide_seller_rate, set_seller_rate, suspend_seller and
// reinstate_seller. Every decision is audited with the checker as its subject.
//
// Collections: sellerApplications, sellers, sellerRates (and users for names and roles).
// A rate is never edited: a change supersedes the old one, so history stays.

import { AppError } from "@/lib/errors";
import { writeAudit } from "@/lib/store/audit";
import { newId } from "@/lib/store/keys";
import { prepareUnique, releaseUnique } from "@/lib/store/unique";
import type { Doc, Store, Tx } from "@/lib/store/types";

import type { Deps } from "../orders-firebase/engine";
import { ms } from "../orders-firebase/engine";

const DAY = 86_400_000;
const invalid = (m: string) => new AppError("VALIDATION", m);
const conflict = (m: string) => new AppError("CONFLICT", m);
const missing = (m: string) => new AppError("NOT_FOUND", m);
const forbidden = (m: string) => new AppError("FORBIDDEN", m);
const idOf = (path: string) => path.split("/").at(-1)!;
const PENDING = "seller-application-pending";
const LIMIT = 200;

/** Moves a person's sign-in role. Called after the database change has committed. */
export type RolePort = { setRole(uid: string, role: "buyer" | "seller" | "admin"): Promise<void> };

function rate(cents: number) {
  if (!Number.isSafeInteger(cents) || cents < 100 || cents > 10_000_000) throw invalid("A rate must be between KES 1 and KES 100,000");
}
function note(text: string | null | undefined, required: boolean): string | null {
  const value = (text ?? "").trim();
  if (value === "" && !required) return null;
  if (value.length < 5 || value.length > 1000) throw invalid("Give a reason between 5 and 1000 characters");
  return value;
}
function minutes(value: number) {
  if (!Number.isInteger(value) || value < 5 || value > 10080) throw invalid("Choose a delivery time");
}

async function hasActivity(tx: Pick<Tx, "query">, userId: string): Promise<boolean> {
  const [orders, credit] = await Promise.all([
    tx.query({ collection: "orders", where: [["buyerId", userId]], limit: 1 }),
    tx.query({ collection: "creditLedger", where: [["buyerId", userId]], limit: 1 }),
  ]);
  return orders.length + credit.length > 0;
}

// ---------------------------------------------------------------------------
// Applicant and checker
// ---------------------------------------------------------------------------

export async function submitApplication(
  deps: Deps,
  input: { userId: string; experience: string; toolsDescription: string; phone: string; telegramUsername: string | null; deliveryMinutes: number; rates: { service_type_id: string; rate_kes_cents: number }[] },
): Promise<string> {
  minutes(input.deliveryMinutes);
  if (input.rates.length < 1 || input.rates.length > 20) throw invalid("Propose a rate for at least one check type");
  if (new Set(input.rates.map((r) => r.service_type_id)).size !== input.rates.length) throw invalid("Each rate needs a different, available check type and an amount from KES 1 to KES 100,000");
  const at = deps.now().toISOString();
  return deps.store.transaction(async (tx) => {
    const account = await tx.get(`users/${input.userId}`);
    if (!account || account.status !== "active" || account.role !== "buyer") throw forbidden("This account cannot apply to be a checker");
    if (await hasActivity(tx, input.userId)) throw conflict("This account has buyer activity. Create a separate account to work as a checker");
    const mine = await tx.query({ collection: "sellerApplications", where: [["userId", input.userId]], orderBy: ["createdAt", "desc"], limit: 5 });
    if (mine.some((r) => r.data.status === "pending")) throw conflict("You already have an application awaiting review");
    if (mine.filter((r) => ms(r.data.createdAt) > ms(at) - DAY).length >= 3) throw new AppError("RATE_LIMITED", "You can apply three times in 24 hours. Try again tomorrow");
    const types = await Promise.all(input.rates.map((r) => tx.get(`serviceTypes/${r.service_type_id}`)));
    input.rates.forEach((r, i) => {
      if (!types[i] || types[i]!.isActive !== true || !Number.isSafeInteger(r.rate_kes_cents) || r.rate_kes_cents < 100 || r.rate_kes_cents > 10_000_000) {
        throw invalid("Each rate needs a different, available check type and an amount from KES 1 to KES 100,000");
      }
    });
    const open = await tx.query({ collection: "sellerRates", where: [["sellerId", input.userId], ["status", "proposed"]] });
    const claim = await prepareUnique(tx, PENDING, input.userId, { userId: input.userId }, "You already have an application awaiting review");
    const id = newId();
    claim.apply();
    tx.create(`sellerApplications/${id}`, {
      userId: input.userId, status: "pending", experience: input.experience.trim(), toolsDescription: input.toolsDescription.trim(), phone: input.phone,
      telegramUsername: input.telegramUsername?.trim() || null, deliveryMinutes: input.deliveryMinutes, reviewedBy: null, reviewedAt: null, reviewNote: null, createdAt: at,
    });
    for (const old of open) tx.update(old.path, { status: "superseded", decidedBy: input.userId, decidedAt: at });
    for (const r of input.rates) {
      tx.create(`sellerRates/${newId()}`, { sellerId: input.userId, serviceTypeId: r.service_type_id, rateKesCents: r.rate_kes_cents, status: "proposed", decidedBy: null, decidedAt: null, decisionNote: null, createdAt: at });
    }
    return id;
  });
}

export async function withdrawApplication(deps: Deps, userId: string): Promise<void> {
  const at = deps.now().toISOString();
  await deps.store.transaction(async (tx) => {
    const pending = (await tx.query({ collection: "sellerApplications", where: [["userId", userId], ["status", "pending"]], limit: 1 }))[0];
    if (!pending) throw missing("There is no application awaiting review");
    const open = await tx.query({ collection: "sellerRates", where: [["sellerId", userId], ["status", "proposed"]] });
    tx.update(pending.path, { status: "withdrawn" });
    releaseUnique(tx, PENDING, userId);
    for (const r of open) tx.update(r.path, { status: "superseded", decidedBy: userId, decidedAt: at });
  });
}

async function requireActiveSeller(tx: Pick<Tx, "get">, sellerId: string): Promise<Doc> {
  const seller = await tx.get(`sellers/${sellerId}`);
  if (!seller || seller.status !== "active") throw forbidden("Only an approved, active checker can do this");
  return seller;
}

export async function proposeRate(deps: Deps, input: { sellerId: string; serviceTypeId: string; rateKesCents: number }): Promise<string> {
  rate(input.rateKesCents);
  const at = deps.now().toISOString();
  return deps.store.transaction(async (tx) => {
    await requireActiveSeller(tx, input.sellerId);
    const type = await tx.get(`serviceTypes/${input.serviceTypeId}`);
    if (!type || type.isActive !== true) throw invalid("That check type is not available");
    const mine = await tx.query({ collection: "sellerRates", where: [["sellerId", input.sellerId]], orderBy: ["createdAt", "desc"], limit: 50 });
    const same = mine.filter((r) => r.data.serviceTypeId === input.serviceTypeId);
    if (same.some((r) => r.data.status === "approved" && r.data.rateKesCents === input.rateKesCents)) throw conflict("That is already your approved rate");
    if (mine.filter((r) => ms(r.data.createdAt) > ms(at) - DAY).length >= 20) throw new AppError("RATE_LIMITED", "Too many rate changes today. Try again tomorrow");
    // Serialises one checker's rate changes.
    tx.update(`sellers/${input.sellerId}`, { ratesChangedAt: at });
    for (const old of same.filter((r) => r.data.status === "proposed")) tx.update(old.path, { status: "superseded", decidedBy: input.sellerId, decidedAt: at });
    const id = newId();
    tx.create(`sellerRates/${id}`, { sellerId: input.sellerId, serviceTypeId: input.serviceTypeId, rateKesCents: input.rateKesCents, status: "proposed", decidedBy: null, decidedAt: null, decisionNote: null, createdAt: at });
    return id;
  });
}

export async function setDeliveryTime(deps: Deps, sellerId: string, deliveryMinutes: number): Promise<void> {
  minutes(deliveryMinutes);
  const at = deps.now().toISOString();
  await deps.store.transaction(async (tx) => {
    const seller = await requireActiveSeller(tx, sellerId);
    if (seller.deliveryMinutes === deliveryMinutes) return;
    const changes = (seller.deliveryChanges as string[] | undefined) ?? [];
    const recent = changes.filter((t) => ms(t) > ms(at) - DAY);
    if (recent.length >= 20) throw new AppError("RATE_LIMITED", "Too many delivery time changes today. Try again tomorrow");
    tx.update(`sellers/${sellerId}`, { deliveryMinutes, deliveryChanges: [...recent, at], updatedAt: at });
  });
}

// ---------------------------------------------------------------------------
// Administrator
// ---------------------------------------------------------------------------

export async function reviewApplication(deps: Deps & RolePort, input: { adminId: string; applicationId: string; approve: boolean; note?: string | null }): Promise<string> {
  const at = deps.now().toISOString();
  const applicantId = await deps.store.transaction(async (tx) => {
    const app = await tx.get(`sellerApplications/${input.applicationId}`);
    if (!app) throw missing("Application not found");
    if (app.status !== "pending") throw conflict("This application is no longer awaiting review");
    const userId = app.userId as string;
    const account = await tx.get(`users/${userId}`);
    const open = await tx.query({ collection: "sellerRates", where: [["sellerId", userId], ["status", "proposed"]] });
    const text = note(input.note, !input.approve);
    if (input.approve) {
      if (!account || account.status !== "active" || account.role !== "buyer") throw conflict("This account can no longer be approved");
      if (await hasActivity(tx, userId)) throw conflict("The applicant now has buyer activity and must use a separate account");
    }
    tx.update(`sellerApplications/${input.applicationId}`, { status: input.approve ? "approved" : "rejected", reviewedBy: input.adminId, reviewedAt: at, reviewNote: text });
    releaseUnique(tx, PENDING, userId);
    if (input.approve) {
      tx.update(`users/${userId}`, { role: "seller", updatedAt: at });
      tx.create(`sellers/${userId}`, { status: "active", deliveryMinutes: app.deliveryMinutes ?? null, telegramChatId: null, approvedBy: input.adminId, approvedAt: at, suspendedAt: null, suspensionReason: null, createdAt: at });
    } else {
      for (const r of open) tx.update(r.path, { status: "rejected", decidedBy: input.adminId, decidedAt: at, decisionNote: text });
    }
    writeAudit(tx, { actorId: input.adminId, action: input.approve ? "seller_application.approved" : "seller_application.rejected", entityType: "sellerApplications", entityId: input.applicationId, subjectId: userId, details: { seller_id: userId, note: text }, at });
    return userId;
  });
  // The sign-in role follows the committed change. A failure here is visible and repairable with the make-role script.
  if (input.approve) {
    try {
      await deps.setRole(applicantId, "seller");
    } catch (error) {
      throw new AppError("UNAVAILABLE", "The checker was approved, but their sign-in role could not be updated. Ask the developer to run the role repair for this account.", { cause: error });
    }
  }
  return applicantId;
}

export async function decideRate(deps: Deps, input: { adminId: string; rateId: string; approve: boolean; note?: string | null }): Promise<string> {
  const at = deps.now().toISOString();
  return deps.store.transaction(async (tx) => {
    const r = await tx.get(`sellerRates/${input.rateId}`);
    if (!r) throw missing("Rate not found");
    const sellerId = r.sellerId as string;
    if (!(await tx.get(`sellers/${sellerId}`))) throw conflict("Approve the application before deciding its rates");
    if (r.status !== "proposed") throw conflict("This rate is no longer awaiting a decision");
    const text = note(input.note, !input.approve);
    let previous: { path: string }[] = [];
    if (input.approve) {
      const type = await tx.get(`serviceTypes/${r.serviceTypeId as string}`);
      if (!type || type.isActive !== true) throw conflict("That check type has been retired");
      previous = await tx.query({ collection: "sellerRates", where: [["sellerId", sellerId], ["serviceTypeId", r.serviceTypeId as string], ["status", "approved"]] });
    }
    for (const old of previous) tx.update(old.path, { status: "superseded" });
    tx.update(`sellerRates/${input.rateId}`, { status: input.approve ? "approved" : "rejected", decidedBy: input.adminId, decidedAt: at, decisionNote: text });
    writeAudit(tx, { actorId: input.adminId, action: input.approve ? "seller_rate.approved" : "seller_rate.rejected", entityType: "sellerRates", entityId: input.rateId, subjectId: sellerId, details: { seller_id: sellerId, service_type_id: r.serviceTypeId as string, rate_kes_cents: r.rateKesCents as number, note: text }, at });
    return sellerId;
  });
}

export async function setRate(deps: Deps, input: { adminId: string; sellerId: string; serviceTypeId: string; rateKesCents: number; note?: string | null }): Promise<string> {
  rate(input.rateKesCents);
  const at = deps.now().toISOString();
  return deps.store.transaction(async (tx) => {
    if (!(await tx.get(`sellers/${input.sellerId}`))) throw missing("Checker not found");
    const type = await tx.get(`serviceTypes/${input.serviceTypeId}`);
    if (!type || type.isActive !== true) throw invalid("That check type is not available");
    const live = await tx.query({ collection: "sellerRates", where: [["sellerId", input.sellerId], ["serviceTypeId", input.serviceTypeId]] });
    const approved = live.find((r) => r.data.status === "approved");
    if (approved && approved.data.rateKesCents === input.rateKesCents) throw conflict("That is already the approved rate");
    const text = note(input.note, false);
    for (const old of live.filter((r) => r.data.status === "approved" || r.data.status === "proposed")) {
      tx.update(old.path, { status: "superseded", decidedBy: (old.data.decidedBy as string | null) ?? input.adminId, decidedAt: (old.data.decidedAt as string | null) ?? at });
    }
    const id = newId();
    tx.create(`sellerRates/${id}`, { sellerId: input.sellerId, serviceTypeId: input.serviceTypeId, rateKesCents: input.rateKesCents, status: "approved", decidedBy: input.adminId, decidedAt: at, decisionNote: text, createdAt: at });
    writeAudit(tx, { actorId: input.adminId, action: "seller_rate.set", entityType: "sellerRates", entityId: id, subjectId: input.sellerId, details: { seller_id: input.sellerId, service_type_id: input.serviceTypeId, rate_kes_cents: input.rateKesCents, previous_rate_kes_cents: (approved?.data.rateKesCents as number | undefined) ?? null, note: text }, at });
    return id;
  });
}

export async function suspendSeller(deps: Deps, input: { adminId: string; sellerId: string; reason: string }): Promise<void> {
  const reason = note(input.reason, true)!;
  const at = deps.now().toISOString();
  await deps.store.transaction(async (tx) => {
    const seller = await tx.get(`sellers/${input.sellerId}`);
    if (!seller) throw missing("Checker not found");
    if (seller.status === "suspended") throw conflict("This checker is already suspended");
    const active = await tx.query({ collection: "orders", where: [["assignedSellerId", input.sellerId], ["status", "assigned"]] });
    tx.update(`sellers/${input.sellerId}`, { status: "suspended", suspendedAt: at, suspensionReason: reason });
    writeAudit(tx, { actorId: input.adminId, action: "seller.suspended", entityType: "sellers", entityId: input.sellerId, subjectId: input.sellerId, details: { seller_id: input.sellerId, note: reason, active_jobs: active.length }, at });
  });
}

export async function reinstateSeller(deps: Deps, input: { adminId: string; sellerId: string; note: string }): Promise<void> {
  const text = note(input.note, true)!;
  const at = deps.now().toISOString();
  await deps.store.transaction(async (tx) => {
    const seller = await tx.get(`sellers/${input.sellerId}`);
    if (!seller) throw missing("Checker not found");
    if (seller.status !== "suspended") throw conflict("This checker is not suspended");
    tx.update(`sellers/${input.sellerId}`, { status: "active", suspendedAt: null, suspensionReason: null });
    writeAudit(tx, { actorId: input.adminId, action: "seller.reinstated", entityType: "sellers", entityId: input.sellerId, subjectId: input.sellerId, details: { seller_id: input.sellerId, note: text, suspended_for: (seller.suspensionReason as string | null) ?? null }, at });
  });
}

// ---------------------------------------------------------------------------
// Views (shaped like the Supabase rows the pages already read)
// ---------------------------------------------------------------------------

const names = async (store: Store, ids: string[]) => {
  const out = new Map<string, Doc>();
  for (const id of new Set(ids)) {
    const u = await store.get(`users/${id}`);
    if (u) out.set(id, u);
  }
  return out;
};
const typeNames = async (store: Store, ids: string[]) => {
  const out = new Map<string, string>();
  for (const id of new Set(ids)) out.set(id, ((await store.get(`serviceTypes/${id}`))?.name as string | undefined) ?? "Check type");
  return out;
};

export async function sellerProfile(store: Store, sellerId: string) {
  const s = await store.get(`sellers/${sellerId}`);
  return s ? { status: s.status as string, delivery_minutes: (s.deliveryMinutes as number | null) ?? null, suspension_reason: (s.suspensionReason as string | null) ?? null, suspended_at: (s.suspendedAt as string | null) ?? null, approved_at: s.approvedAt as string } : null;
}

const applicationRow = (id: string, a: Doc) => ({
  id, user_id: a.userId as string, status: a.status as string, experience: a.experience as string, tools_description: a.toolsDescription as string, phone: a.phone as string,
  telegram_username: (a.telegramUsername as string | null) ?? null, delivery_minutes: (a.deliveryMinutes as number | null) ?? null, review_note: (a.reviewNote as string | null) ?? null,
  reviewed_at: (a.reviewedAt as string | null) ?? null, created_at: a.createdAt as string,
});

export async function latestApplication(store: Store, userId: string) {
  const r = (await store.query({ collection: "sellerApplications", where: [["userId", userId]], orderBy: ["createdAt", "desc"], limit: 1 }))[0];
  return r ? applicationRow(idOf(r.path), r.data) : null;
}

export async function getApplication(store: Store, applicationId: string) {
  const a = await store.get(`sellerApplications/${applicationId}`);
  if (!a) return null;
  const u = await store.get(`users/${a.userId as string}`);
  return { ...applicationRow(applicationId, a), applicant: u ? { full_name: (u.fullName as string) ?? "", status: u.status as string, role: u.role as string, created_at: u.createdAt as string } : null };
}

export async function listApplications(store: Store, queue: "pending" | "closed") {
  const rows = queue === "pending"
    ? await store.query({ collection: "sellerApplications", where: [["status", "pending"]], orderBy: ["createdAt", "asc"], limit: LIMIT })
    : (await Promise.all(["approved", "rejected", "withdrawn"].map((s) => store.query({ collection: "sellerApplications", where: [["status", s]], orderBy: ["createdAt", "desc"], limit: 20 }))))
        .flat().sort((a, b) => String(b.data.createdAt).localeCompare(String(a.data.createdAt))).slice(0, 20);
  const users = await names(store, rows.map((r) => r.data.userId as string));
  return rows.map((r) => ({ id: idOf(r.path), status: r.data.status as string, created_at: r.data.createdAt as string, phone: r.data.phone as string, applicant: { full_name: (users.get(r.data.userId as string)?.fullName as string) ?? "" } }));
}

export async function listSellers(store: Store) {
  const rows = await store.query({ collection: "sellers", orderBy: ["approvedAt", "desc"], limit: LIMIT });
  const users = await names(store, rows.map((r) => idOf(r.path)));
  return rows.map((r) => ({ user_id: idOf(r.path), status: r.data.status as string, delivery_minutes: (r.data.deliveryMinutes as number | null) ?? null, approved_at: r.data.approvedAt as string, account: { full_name: (users.get(idOf(r.path))?.fullName as string) ?? "" } }));
}

export async function sellerDetail(store: Store, sellerId: string) {
  const s = await store.get(`sellers/${sellerId}`);
  if (!s) return null;
  const u = await store.get(`users/${sellerId}`);
  return { user_id: sellerId, status: s.status as string, delivery_minutes: (s.deliveryMinutes as number | null) ?? null, approved_at: s.approvedAt as string, suspended_at: (s.suspendedAt as string | null) ?? null, suspension_reason: (s.suspensionReason as string | null) ?? null, account: { full_name: (u?.fullName as string) ?? "", phone: (u?.phone as string | null) ?? null, status: (u?.status as string) ?? "active" } };
}

export async function sellerRates(store: Store, sellerId: string) {
  const rows = await store.query({ collection: "sellerRates", where: [["sellerId", sellerId]], orderBy: ["createdAt", "desc"], limit: LIMIT });
  const t = await typeNames(store, rows.map((r) => r.data.serviceTypeId as string));
  return rows.map((r) => ({ id: idOf(r.path), service_type_id: r.data.serviceTypeId as string, rate_kes_cents: r.data.rateKesCents as number, status: r.data.status as string, decision_note: (r.data.decisionNote as string | null) ?? null, decided_at: (r.data.decidedAt as string | null) ?? null, created_at: r.data.createdAt as string, service: { name: t.get(r.data.serviceTypeId as string)! } }));
}

async function pendingRates(store: Store) {
  const rows = await store.query({ collection: "sellerRates", where: [["status", "proposed"]], orderBy: ["createdAt", "asc"], limit: 1000 });
  const users = await names(store, rows.map((r) => r.data.sellerId as string));
  // Applicants' rates wait for their review; only approved checkers appear here.
  return { rows: rows.filter((r) => users.get(r.data.sellerId as string)?.role === "seller"), users };
}

export async function listPendingRates(store: Store) {
  const { rows, users } = await pendingRates(store);
  const t = await typeNames(store, rows.map((r) => r.data.serviceTypeId as string));
  return rows.slice(0, LIMIT).map((r) => ({ id: idOf(r.path), seller_id: r.data.sellerId as string, rate_kes_cents: r.data.rateKesCents as number, created_at: r.data.createdAt as string, service: { name: t.get(r.data.serviceTypeId as string)! }, seller: { full_name: (users.get(r.data.sellerId as string)?.fullName as string) ?? "", role: "seller" } }));
}
export const countPendingRates = async (store: Store) => (await pendingRates(store)).rows.length;
export async function countPendingApplications(store: Store) {
  return (await store.query({ collection: "sellerApplications", where: [["status", "pending"]], limit: 1000 })).length;
}
export async function buyerActivity(store: Store, userId: string) {
  return store.transaction((tx) => hasActivity(tx, userId));
}
export async function accountContact(store: Store, userId: string) {
  const u = await store.get(`users/${userId}`);
  return { email: (u?.email as string | null) ?? null, phone: (u?.phone as string | null) ?? null };
}
