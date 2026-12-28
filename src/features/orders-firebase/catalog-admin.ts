// Administrator settings on the Store: check types, buyer prices, the exchange rate
// and payment methods. Ports of create_check_type, set_check_type_active,
// set_buyer_price, retire_buyer_price, set_exchange_rate, set_payment_method and
// retire_payment_method. Prices, rates and methods are never edited: a change
// retires the old record and adds a new one, so history stays.

import { AppError } from "@/lib/errors";
import { writeAudit } from "@/lib/store/audit";
import { prepareNext } from "@/lib/store/counter";
import { newId } from "@/lib/store/keys";
import { claimUnique } from "@/lib/store/unique";
import type { Tx } from "@/lib/store/types";

import { type Deps } from "./engine";
import { prepareOpenRequests } from "./payment-requests";

const invalid = (message: string) => new AppError("VALIDATION", message);
const conflict = (message: string) => new AppError("CONFLICT", message);
const idOf = (path: string) => path.split("/").at(-1)!;
export const REOPEN_BATCH = 25;

// ---------------------------------------------------------------------------
// Check types
// ---------------------------------------------------------------------------
export async function createCheckType(
  deps: Deps, input: { adminId: string; code: string; name: string; description: string; required: string[] },
): Promise<string> {
  const name = input.name.trim();
  if (new Set(input.required).size !== input.required.length || input.required.length === 0) throw invalid("Choose each required report once");
  return createCheckTypeIn(deps, input, name);
}

async function createCheckTypeIn(
  deps: Deps, input: { adminId: string; code: string; description: string; required: string[] }, name: string,
): Promise<string> {
  try {
    return await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const id = newId();
    claimUnique(tx, "check-type-code", input.code, { id });
    claimUnique(tx, "check-type-name", name, { id }, { caseInsensitive: true });
    tx.create(`serviceTypes/${id}`, {
      code: input.code, name, description: input.description.trim(), requiredReportKinds: input.required, isActive: true, createdAt: at,
    });
    writeAudit(tx, { actorId: input.adminId, action: "check_type.created", entityType: "serviceTypes", entityId: id, details: { name, required: input.required.join(",") }, at });
    return id;
    });
  } catch (error) {
    if (error instanceof AppError && error.code === "CONFLICT") throw conflict("A check type with that name already exists");
    throw error;
  }
}

export async function setCheckTypeActive(deps: Deps, input: { adminId: string; serviceTypeId: string; active: boolean }): Promise<void> {
  await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const type = await tx.get(`serviceTypes/${input.serviceTypeId}`);
    if (!type || (type.isActive === true) === input.active) throw conflict("That check type was not changed");
    tx.update(`serviceTypes/${input.serviceTypeId}`, { isActive: input.active });
    writeAudit(tx, {
      actorId: input.adminId, action: input.active ? "check_type.activated" : "check_type.retired", entityType: "serviceTypes",
      entityId: input.serviceTypeId, details: {}, at,
    });
  });
}

// ---------------------------------------------------------------------------
// Buyer prices
// ---------------------------------------------------------------------------
export async function setBuyerPrice(
  deps: Deps, input: { adminId: string; serviceTypeId: string; turnaroundMinutes: number; priceKesCents: number },
): Promise<string> {
  if (!Number.isInteger(input.turnaroundMinutes) || input.turnaroundMinutes < 15 || input.turnaroundMinutes > 10080) throw invalid("Choose a turnaround time");
  if (!Number.isInteger(input.priceKesCents) || input.priceKesCents < 100 || input.priceKesCents > 10_000_000) {
    throw invalid("A price must be between KES 1 and KES 100,000");
  }
  return deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const type = await tx.get(`serviceTypes/${input.serviceTypeId}`);
    if (!type || type.isActive !== true) throw invalid("That check type is not available");
    const current = await tx.query({
      collection: "buyerPrices",
      where: [["serviceTypeId", input.serviceTypeId], ["turnaroundMinutes", input.turnaroundMinutes], ["retired", false]],
    });
    const previous = current[0]?.data.priceKesCents as number | undefined;
    if (previous === input.priceKesCents) throw conflict("That is already the price");
    // Serialises price changes for one check type.
    tx.update(`serviceTypes/${input.serviceTypeId}`, { priceChangedAt: at });
    for (const old of current) tx.update(old.path, { retired: true, retiredAt: at });
    const id = newId();
    tx.create(`buyerPrices/${id}`, {
      serviceTypeId: input.serviceTypeId, turnaroundMinutes: input.turnaroundMinutes, priceKesCents: input.priceKesCents,
      retired: false, retiredAt: null, createdBy: input.adminId, createdAt: at,
    });
    writeAudit(tx, {
      actorId: input.adminId, action: "buyer_price.set", entityType: "buyerPrices", entityId: id,
      details: { serviceTypeId: input.serviceTypeId, turnaroundMinutes: input.turnaroundMinutes, priceKesCents: input.priceKesCents, previousPriceKesCents: previous ?? null }, at,
    });
    return id;
  });
}

export async function retireBuyerPrice(deps: Deps, input: { adminId: string; priceId: string }): Promise<void> {
  await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const price = await tx.get(`buyerPrices/${input.priceId}`);
    if (!price || price.retired === true) throw conflict("That price was already withdrawn");
    tx.update(`buyerPrices/${input.priceId}`, { retired: true, retiredAt: at });
    writeAudit(tx, {
      actorId: input.adminId, action: "buyer_price.retired", entityType: "buyerPrices", entityId: input.priceId,
      details: { turnaroundMinutes: price.turnaroundMinutes as number, priceKesCents: price.priceKesCents as number }, at,
    });
  });
}

// ---------------------------------------------------------------------------
// Exchange rate
// ---------------------------------------------------------------------------
/** The text stored for a rate: at most four decimals, no floating point drift. */
export function rateText(value: number): string {
  if (!Number.isFinite(value) || value < 1 || value > 100000 || Math.abs(value * 10000 - Math.round(value * 10000)) > 1e-6) {
    throw invalid("Enter KES per USDT between 1 and 100,000, with up to 4 decimals");
  }
  return (Math.round(value * 10000) / 10000).toFixed(4);
}

export async function setExchangeRate(deps: Deps, input: { adminId: string; kesPerUsdt: number }): Promise<number> {
  const text = rateText(input.kesPerUsdt);
  return deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const current = await tx.get("settings/exchangeRate");
    if (current && Number(current.kesPerUsdt) === Number(text)) throw conflict("That is already the exchange rate");
    const next = await prepareNext(tx, "exchangeRates");
    next.apply();
    tx.set(`exchangeRates/${next.value}`, { id: next.value, kesPerUsdt: text, setBy: input.adminId, createdAt: at });
    tx.set("settings/exchangeRate", { id: next.value, kesPerUsdt: text, createdAt: at });
    writeAudit(tx, {
      actorId: input.adminId, action: "exchange_rate.set", entityType: "exchangeRates", entityId: String(next.value),
      details: { kesPerUsdt: text, previousKesPerUsdt: (current?.kesPerUsdt as string | undefined) ?? null }, at,
    });
    return next.value;
  });
}

// ---------------------------------------------------------------------------
// Payment methods
// ---------------------------------------------------------------------------
type OrderCharge = { priceKesCents: number; creditAppliedKesCents: number; receivedKesCents?: number; settledAt: string | null; voidedAt: string | null; kesPerUsdt: string };

async function reopenBatch(deps: Deps, orderIds: string[]): Promise<void> {
  await deps.store.transaction(async (tx: Tx) => {
    const at = deps.now().toISOString();
    const reopened = [];
    for (const orderId of orderIds) {
      const order = await tx.get(`orders/${orderId}`);
      const charge = (order?.charge ?? null) as OrderCharge | null;
      if (!order || order.status !== "awaiting_payment" || !charge || charge.settledAt || charge.voidedAt) continue;
      const outstanding = Math.max(0, charge.priceKesCents - charge.creditAppliedKesCents - (charge.receivedKesCents ?? 0));
      reopened.push(await prepareOpenRequests(tx, { orderId, buyerId: order.buyerId as string, outstandingKesCents: outstanding, kesPerUsdt: charge.kesPerUsdt, at }));
    }
    for (const r of reopened) r.apply();
  });
}

/**
 * Brings payment instructions on unpaid orders in line with the current methods.
 * Runs in batches of its own transactions, so it is safe to repeat if interrupted.
 */
export async function reopenUnpaidPaymentRequests(deps: Deps): Promise<void> {
  const unpaid = await deps.store.query({ collection: "orders", where: [["status", "awaiting_payment"]], limit: 5000 });
  const ids = unpaid.map((o) => idOf(o.path));
  for (let i = 0; i < ids.length; i += REOPEN_BATCH) await reopenBatch(deps, ids.slice(i, i + REOPEN_BATCH));
}

export async function setPaymentMethod(
  deps: Deps,
  input: { adminId: string; currency: string; name: string; receiver: string; instructions: string; provider: string },
): Promise<string> {
  const name = input.name.trim();
  const receiver = input.receiver.trim();
  const instructions = input.instructions.trim();
  if (!["KES", "USDT"].includes(input.currency) || name.length < 2 || name.length > 80 || receiver.length < 3 || receiver.length > 200
    || instructions.length > 1000 || !["manual", "binance_pay"].includes(input.provider)) {
    throw invalid("Check the payment method details");
  }
  if (input.provider === "binance_pay" && (input.currency !== "USDT" || !/^[0-9]{4,20}$/.test(receiver))) {
    throw invalid("Binance Pay needs USDT and your numeric Binance ID");
  }
  const id = await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const live = await tx.query({ collection: "paymentMethods", where: [["currency", input.currency], ["retired", false]] });
    for (const old of live) tx.update(old.path, { retired: true, retiredAt: at });
    const newMethod = newId();
    tx.create(`paymentMethods/${newMethod}`, {
      currency: input.currency, name, receiver, instructions, provider: input.provider, retired: false, retiredAt: null, createdBy: input.adminId, createdAt: at,
    });
    writeAudit(tx, {
      actorId: input.adminId, action: "payment_method.set", entityType: "paymentMethods", entityId: newMethod,
      details: { currency: input.currency, name, receiver, provider: input.provider }, at,
    });
    return newMethod;
  });
  await reopenUnpaidPaymentRequests(deps);
  return id;
}

export async function retirePaymentMethod(deps: Deps, input: { adminId: string; methodId: string }): Promise<void> {
  await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const method = await tx.get(`paymentMethods/${input.methodId}`);
    if (!method || method.retired === true) throw conflict("That payment method was already removed");
    tx.update(`paymentMethods/${input.methodId}`, { retired: true, retiredAt: at });
    writeAudit(tx, {
      actorId: input.adminId, action: "payment_method.retired", entityType: "paymentMethods", entityId: input.methodId,
      details: { currency: method.currency as string, name: method.name as string }, at,
    });
  });
  await reopenUnpaidPaymentRequests(deps);
}
