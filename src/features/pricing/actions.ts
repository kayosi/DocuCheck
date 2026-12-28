"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireRole } from "@/features/auth/session";
import type { ActionState } from "@/lib/action-state";
import { runFormAction } from "@/lib/action";
import { backend } from "@/lib/backend";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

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
      if (backend() === "firebase") {
        const { catalog, deps } = await firebaseParts();
        await catalog.setBuyerPrice(deps, { adminId: admin.id, serviceTypeId, turnaroundMinutes, priceKesCents: price });
        return saved("Price saved. It applies to new orders.");
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "set buyer price",
        await supabase.rpc("set_buyer_price", {
          p_service_type_id: serviceTypeId,
          p_turnaround_minutes: turnaroundMinutes,
          p_price_kes_cents: price,
        }),
      );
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
      if (backend() === "firebase") {
        const { catalog, deps } = await firebaseParts();
        await catalog.retireBuyerPrice(deps, { adminId: admin.id, priceId });
        finish("price-withdrawn");
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "withdraw price",
        await supabase.rpc("retire_buyer_price", { p_price_id: priceId }),
      );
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
      if (backend() === "firebase") {
        const { catalog, deps } = await firebaseParts();
        await catalog.setExchangeRate(deps, { adminId: admin.id, kesPerUsdt: Number(kesPerUsdt) });
        return saved("Exchange rate saved. It applies to new orders.");
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "set exchange rate",
        await supabase.rpc("set_exchange_rate", { p_kes_per_usdt: kesPerUsdt }),
      );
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
      if (backend() === "firebase") {
        const { catalog, deps } = await firebaseParts();
        await catalog.setPaymentMethod(deps, { adminId: admin.id, currency, name, receiver, instructions, provider });
        return saved(`${currency} payment details saved. Buyers see them now.`);
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "set payment method",
        await supabase.rpc("set_payment_method", {
          p_currency: currency,
          p_name: name,
          p_receiver: receiver,
          p_instructions: instructions,
          p_provider: provider,
        }),
      );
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
      if (backend() === "firebase") {
        const { catalog, deps } = await firebaseParts();
        await catalog.retirePaymentMethod(deps, { adminId: admin.id, methodId });
        finish("method-removed");
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "remove payment method",
        await supabase.rpc("retire_payment_method", { p_method_id: methodId }),
      );
      finish("method-removed");
    },
  });
}
