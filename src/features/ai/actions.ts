"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireRole } from "@/features/auth/session";
import type { ActionState } from "@/lib/action-state";
import { runFormAction } from "@/lib/action";
import { backend } from "@/lib/backend";
import { serverEnv } from "@/lib/env/server";
import { AppError, unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { createProvider, PROVIDER_KEY_NAMES } from "./provider";
import {
  cancelSubscriptionSchema,
  deleteConversationSchema,
  grantSubscriptionSchema,
  planServicesFrom,
  saveServiceSchema,
  savePlanSchema,
  serviceCostsSchema,
  sendMessageSchema,
  startConversationSchema,
  subscribeSchema,
} from "./schemas";
import { sendAiMessage } from "./service.server";

import type { Route } from "next";

async function fb() {
  const [core, runtime] = await Promise.all([import("../ai-firebase/core"), import("../orders-firebase/runtime")]);
  return { core, deps: runtime.orderDeps() };
}

// Each action checks the role here and the database function checks the caller
// again. Who may use which service, and how many messages are left, is decided
// in the database, never here.

export async function subscribeAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "ai.subscribe",
    schema: subscribeSchema,
    formData,
    handler: async ({ planId, expectedPrice, requestId }) => {
      const user = await requireRole("buyer");
      if (backend() === "firebase") {
        const { core, deps } = await fb();
        await core.buySubscription(deps, { buyerId: user.id, planId, expectedPriceKesCents: expectedPrice, requestId });
        revalidatePath("/buyer", "layout");
        return { status: "success", message: "Your subscription is active." };
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "buy subscription",
        await supabase.rpc("buy_subscription", {
          p_plan_id: planId,
          p_expected_price_kes_cents: expectedPrice,
          p_request_id: requestId,
        }),
      );
      revalidatePath("/buyer", "layout");
      return { status: "success", message: "Your subscription is active." };
    },
  });
}

export async function startConversationAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "ai.start_conversation",
    schema: startConversationSchema,
    formData,
    handler: async ({ service }) => {
      const user = await requireRole("buyer");
      if (backend() === "firebase") {
        const { core, deps } = await fb();
        const id = await core.startAiConversation(deps, user.id, service);
        redirect(`/buyer/services/${service}?chat=${id}` as Route);
      }
      const supabase = await createSupabaseServerClient();
      const id = unwrap(
        "start conversation",
        await supabase.rpc("start_ai_conversation", { p_service: service }),
      );
      redirect(`/buyer/services/${service}?chat=${id}` as Route);
    },
  });
}

export async function sendAiMessageAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "ai.send_message",
    schema: sendMessageSchema,
    formData,
    handler: async ({ conversationId, content }) => {
      const user = await requireRole("buyer");
      try {
        await sendAiMessage({ conversationId, content, buyerId: user.id });
      } finally {
        // Show the buyer's message, or the unchanged quota, whichever happened.
        revalidatePath("/buyer/services", "layout");
      }
      return { status: "success" };
    },
  });
}

export async function deleteConversationAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "ai.delete_conversation",
    schema: deleteConversationSchema,
    formData,
    handler: async ({ conversationId, service }) => {
      const user = await requireRole("buyer");
      if (backend() === "firebase") {
        const { core, deps } = await fb();
        await core.deleteAiConversation(deps, user.id, conversationId);
        revalidatePath("/buyer/services", "layout");
        redirect(`/buyer/services/${service}` as Route);
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "delete conversation",
        await supabase.rpc("delete_ai_conversation", { p_conversation_id: conversationId }),
      );
      revalidatePath("/buyer/services", "layout");
      redirect(`/buyer/services/${service}` as Route);
    },
  });
}

// ---------------------------------------------------------------------------
// Administrator
// ---------------------------------------------------------------------------

export async function saveAiServiceAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "ai.save_service",
    schema: saveServiceSchema,
    formData,
    handler: async (input) => {
      const admin = await requireRole("admin");
      if (input.enabled) {
        if (!input.model) {
          throw new AppError("VALIDATION", "Enter the model name before switching the service on.");
        }
        // A service must not be offered to buyers if it cannot answer them.
        if (!createProvider(input.provider, serverEnv())) {
          throw new AppError(
            "VALIDATION",
            `Set ${PROVIDER_KEY_NAMES[input.provider]} on the server before switching this service on.`,
          );
        }
      }
      if (backend() === "firebase") {
        const { core, deps } = await fb();
        await core.adminSaveAiService(deps, { adminId: admin.id, code: input.code, name: input.name, description: input.description, provider: input.provider, model: input.model, systemPrompt: input.systemPrompt, enabled: input.enabled });
        revalidatePath("/admin/services");
        return { status: "success", message: "Service saved." };
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "save ai service",
        await supabase.rpc("admin_save_ai_service", {
          p_code: input.code,
          p_name: input.name,
          p_description: input.description,
          p_provider: input.provider,
          p_model: input.model,
          p_system_prompt: input.systemPrompt,
          p_enabled: input.enabled,
        }),
      );
      revalidatePath("/admin/services");
      return { status: "success", message: "Service saved." };
    },
  });
}

export async function savePlanAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "ai.save_plan",
    schema: savePlanSchema,
    formData,
    handler: async (input) => {
      const admin = await requireRole("admin");
      const services = planServicesFrom(input);
      if ("error" in services) throw new AppError("VALIDATION", services.error);
      if (backend() === "firebase") {
        const { core, deps } = await fb();
        await core.adminSavePlan(deps, { adminId: admin.id, planId: input.planId || undefined, code: input.code, name: input.name, description: input.description ?? "", priceKesCents: input.priceKes, durationDays: input.durationDays, active: input.active, services });
        revalidatePath("/admin/services");
        return { status: "success", message: input.planId ? "Plan saved. Existing subscriptions keep what they bought." : "Plan created." };
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "save plan",
        await supabase.rpc("admin_save_plan", {
          p_code: input.code,
          p_name: input.name,
          p_description: input.description ?? "",
          p_price_kes_cents: input.priceKes,
          p_duration_days: input.durationDays,
          p_active: input.active,
          p_services: services,
          p_plan_id: input.planId || undefined,
        }),
      );
      revalidatePath("/admin/services");
      return {
        status: "success",
        message: input.planId
          ? "Plan saved. Existing subscriptions keep what they bought."
          : "Plan created.",
      };
    },
  });
}

export async function grantSubscriptionAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "ai.grant_subscription",
    schema: grantSubscriptionSchema,
    formData,
    handler: async ({ buyerId, planId, days, note }) => {
      const admin = await requireRole("admin");
      if (backend() === "firebase") {
        const { core, deps } = await fb();
        await core.adminGrantSubscription(deps, { adminId: admin.id, buyerId, planId, note, days: days === "" || days === undefined ? null : days });
        revalidatePath("/admin/subscriptions");
        return { status: "success", message: "Subscription granted. No sale was recorded." };
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "grant subscription",
        await supabase.rpc("admin_grant_subscription", {
          p_buyer_id: buyerId,
          p_plan_id: planId,
          p_note: note,
          p_days: days === "" || days === undefined ? undefined : days,
        }),
      );
      revalidatePath("/admin/subscriptions");
      return { status: "success", message: "Subscription granted. No sale was recorded." };
    },
  });
}

export async function cancelSubscriptionAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "ai.cancel_subscription",
    schema: cancelSubscriptionSchema,
    formData,
    handler: async ({ subscriptionId, reason }) => {
      const admin = await requireRole("admin");
      if (backend() === "firebase") {
        const { core, deps } = await fb();
        await core.adminCancelSubscription(deps, { adminId: admin.id, subscriptionId, reason });
        revalidatePath("/admin/subscriptions");
        return { status: "success", message: "Subscription cancelled." };
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "cancel subscription",
        await supabase.rpc("admin_cancel_subscription", {
          p_subscription_id: subscriptionId,
          p_reason: reason,
        }),
      );
      revalidatePath("/admin/subscriptions");
      return { status: "success", message: "Subscription cancelled." };
    },
  });
}

export async function saveServiceCostsAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "ai.save_costs",
    schema: serviceCostsSchema,
    formData,
    handler: async ({ code, input, output }) => {
      const admin = await requireRole("admin");
      if (backend() === "firebase") {
        const { core, deps } = await fb();
        await core.adminSetAiServiceCosts(deps, { adminId: admin.id, code, inputUsd: input, outputUsd: output });
        revalidatePath("/admin/subscriptions");
        return { status: "success", message: "Prices saved." };
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "save ai costs",
        await supabase.rpc("admin_set_ai_service_costs", {
          p_code: code,
          p_input_usd_per_mtok: input as number,
          p_output_usd_per_mtok: output as number,
        }),
      );
      revalidatePath("/admin/subscriptions");
      return { status: "success", message: "Prices saved." };
    },
  });
}
