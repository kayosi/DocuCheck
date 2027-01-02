"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireRole } from "@/features/auth/session";
import { runFormAction } from "@/lib/action";
import type { ActionState } from "@/lib/action-state";

import {
exchangeRateSchema,
paymentMethodSchema,
priceSchema,
retirePaymentMethodSchema,
retirePriceSchema,
} from "./schemas";

// Administrator settings. Each database function checks the administrator,
// makes the change and writes the audit entry in one transaction.

async function firebaseParts() {
  const [catalog, { orderDeps }] = await Promise.all([
    import("../orders-firebase/catalog-admin"),
    import("../orders-firebase/runtime"),
  ]);
  return { catalog, deps: orderDeps() };
}

function saved(message: string): ActionState {
  revalidatePath("/", "layout");
  return { status: "success", message };
}

/** For buttons that disappear once used: re-render with a confirmation. */
function finish(done: string): never {
  revalidatePath("/", "layout");
  redirect(`/admin/pricing?done=${done}`);
}

export async function setBuyerPriceAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "pricing.set_price",
    schema: priceSchema,
    formData,
    handler: async ({ serviceTypeId, turnaroundMinutes, price }) => {
      const admin = await requireRole("admin");
      const { catalog, deps } = await firebaseParts();
      await catalog.setBuyerPrice(deps, { adminId: admin.id, serviceTypeId, turnaroundMinutes, priceKesCents: price });
      return saved("Price saved. It applies to new orders.");
    },
  });
}

export async function retireBuyerPriceAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "pricing.retire_price",
    schema: retirePriceSchema,
    formData,
    handler: async ({ priceId }) => {
      const admin = await requireRole("admin");
      const { catalog, deps } = await firebaseParts();
      await catalog.retireBuyerPrice(deps, { adminId: admin.id, priceId });
      finish("price-withdrawn");
    },
  });
}

export async function setExchangeRateAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "pricing.set_exchange_rate",
    schema: exchangeRateSchema,
    formData,
    handler: async ({ kesPerUsdt }) => {
      const admin = await requireRole("admin");
      const { catalog, deps } = await firebaseParts();
      await catalog.setExchangeRate(deps, { adminId: admin.id, kesPerUsdt: Number(kesPerUsdt) });
      return saved("Exchange rate saved. It applies to new orders.");
    },
  });
}

export async function setPaymentMethodAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "pricing.set_payment_method",
    schema: paymentMethodSchema,
    formData,
    handler: async ({ currency, name, receiver, instructions, provider }) => {
      const admin = await requireRole("admin");
      const { catalog, deps } = await firebaseParts();
      await catalog.setPaymentMethod(deps, { adminId: admin.id, currency, name, receiver, instructions, provider });
      return saved(`${currency} payment details saved. Buyers see them now.`);
    },
  });
}

export async function retirePaymentMethodAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "pricing.retire_payment_method",
    schema: retirePaymentMethodSchema,
    formData,
    handler: async ({ methodId }) => {
      const admin = await requireRole("admin");
      const { catalog, deps } = await firebaseParts();
      await catalog.retirePaymentMethod(deps, { adminId: admin.id, methodId });
      finish("method-removed");
    },
  });
}
