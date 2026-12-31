"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireRole } from "@/features/auth/session";
import { cleanFilename } from "@/features/documents/rules";
import type { UploadTicket } from "@/features/documents/upload";
import type { ActionState } from "@/lib/action-state";
import { runDataAction, runFormAction, type ActionResult } from "@/lib/action";
import { backend } from "@/lib/backend";
import { AppError, unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

import { completeEvidenceUpload, startEvidenceUpload, type EvidenceOutcome } from "./evidence";
import { evidenceProblem, evidenceTypeFor } from "./rules";
import { applyCreditSchema, paymentRefSchema, submitPaymentSchema } from "./schemas";
import { runPaymentCheck } from "./verification.server";
import type { Route } from "next";

// Buyer payment actions. Each database function checks the buyer owns the order.

const startSchema = z.object({
  orderId: uuidSchema,
  name: z.string().max(1000).transform(cleanFilename),
  size: z.number().int().nonnegative(),
});

export async function startEvidenceUploadAction(input: {
  orderId: string;
  name: string;
  size: number;
}): Promise<ActionResult<UploadTicket>> {
  return runDataAction("payments.start_evidence", async () => {
    await requireRole("buyer");
    const parsed = startSchema.safeParse(input);
    if (!parsed.success) throw new AppError("VALIDATION", "Choose a PNG, JPEG or PDF file.");
    const { orderId, name, size } = parsed.data;
    if (backend() === "firebase") {
      const viewer = await requireRole("buyer");
      const [evidence, { reportDeps }] = await Promise.all([import("../orders-firebase/evidence"), import("../orders-firebase/runtime")]);
      return evidence.registerEvidenceUpload(reportDeps(), { buyerId: viewer.id, orderId, filename: name, sizeBytes: size });
    }
    const problem = evidenceProblem(name, size);
    if (problem) throw new AppError("VALIDATION", problem);
    return startEvidenceUpload({ orderId, size, type: evidenceTypeFor(name)! });
  });
}

export async function finishEvidenceUploadAction(
  uploadId: string,
): Promise<ActionResult<EvidenceOutcome>> {
  return runDataAction("payments.finish_evidence", async () => {
    const viewer = await requireRole("buyer");
    const parsed = uuidSchema.safeParse(uploadId);
    if (!parsed.success) throw new AppError("NOT_FOUND", "Upload not found.");
    if (backend() === "firebase") {
      const [evidence, { reportDeps }] = await Promise.all([import("../orders-firebase/evidence"), import("../orders-firebase/runtime")]);
      return evidence.completeEvidenceUpload(reportDeps(), viewer.id, parsed.data);
    }
    return completeEvidenceUpload(viewer.id, parsed.data);
  });
}

async function firebaseParts() {
  const [payments, { orderDeps }] = await Promise.all([
    import("../orders-firebase/payments"),
    import("../orders-firebase/runtime"),
  ]);
  return { payments, deps: orderDeps() };
}

const duplicateMessage: ActionState = {
  status: "error",
  message:
    "That transaction ID has already been submitted. Check you copied the right one. If it is your payment, contact support with proof.",
};

const orderPage = (orderId: string, done?: string) =>
  `/buyer/orders/${orderId}${done ? `?done=${done}` : ""}` as Route;

export async function submitPaymentAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "payments.submit",
    schema: submitPaymentSchema,
    formData,
    handler: async ({ orderId, requestId, transactionId, evidenceUploadId }) => {
      const viewer = await requireRole("buyer");
      if (backend() === "firebase") {
        const { payments, deps } = await firebaseParts();
        let outcome: string;
        try {
          outcome = await payments.submitPayment(deps, { buyerId: viewer.id, requestId, transactionId, evidenceUploadId });
        } catch (error) {
          revalidatePath(`/buyer/orders/${orderId}`);
          throw error;
        }
        if (outcome === "duplicate") return duplicateMessage;
        await runPaymentCheck();
        revalidatePath("/", "layout");
        redirect(orderPage(orderId, "payment-submitted"));
      }
      const supabase = await createSupabaseServerClient();
      const result = await supabase.rpc("submit_payment", {
        p_request_id: requestId,
        p_transaction_id: transactionId,
        p_evidence_upload_id: evidenceUploadId,
      });
      // A refusal often means the amount or account changed: show the current ones.
      if (result.error) revalidatePath(`/buyer/orders/${orderId}`);
      if (unwrap("submit payment", result) === "duplicate") {
        return duplicateMessage;
      }
      // Confirms straight away when automatic checking is on.
      await runPaymentCheck();
      revalidatePath("/", "layout");
      redirect(orderPage(orderId, "payment-submitted"));
    },
  });
}

/** "Check again": the provider is queried at most once every few seconds. */
export async function recheckPaymentAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "payments.recheck",
    schema: paymentRefSchema,
    formData,
    handler: async ({ orderId, paymentId }) => {
      const viewer = await requireRole("buyer");
      const supabase = backend() === "firebase" ? null : await createSupabaseServerClient();
      const status = async (): Promise<string | undefined> => {
        if (!supabase) {
          const { deps } = await firebaseParts();
          const payment = await deps.store.get(`payments/${paymentId}`);
          const mine = payment && payment.orderId === orderId && payment.buyerId === viewer.id;
          return mine ? (payment.status as string) : undefined;
        }
        return unwrap(
          "load payment status",
          await supabase
            .from("payments")
            .select("status")
            .eq("id", paymentId)
            .eq("order_id", orderId)
            .eq("buyer_id", viewer.id)
            .maybeSingle(),
        )?.status;
      };
      if (!(await status())) throw new AppError("NOT_FOUND", "Payment not found.");
      await runPaymentCheck();
      const now = await status();
      revalidatePath("/", "layout");
      if (now === "pending") {
        return {
          status: "success",
          message: "Not confirmed yet. We will keep checking. Do not pay again.",
        };
      }
      redirect(orderPage(orderId));
    },
  });
}

export async function withdrawPaymentAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "payments.withdraw",
    schema: paymentRefSchema,
    formData,
    handler: async ({ orderId, paymentId }) => {
      const viewer = await requireRole("buyer");
      if (backend() === "firebase") {
        const { payments, deps } = await firebaseParts();
        try {
          await payments.withdrawPayment(deps, viewer.id, paymentId);
        } catch (error) {
          revalidatePath(`/buyer/orders/${orderId}`);
          throw error;
        }
        revalidatePath("/", "layout");
        redirect(orderPage(orderId, "payment-withdrawn"));
      }
      const supabase = await createSupabaseServerClient();
      const result = await supabase.rpc("withdraw_payment", { p_payment_id: paymentId });
      if (result.error) revalidatePath(`/buyer/orders/${orderId}`);
      unwrap("withdraw payment", result);
      revalidatePath("/", "layout");
      redirect(orderPage(orderId, "payment-withdrawn"));
    },
  });
}

export async function applyCreditAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "payments.apply_credit",
    schema: applyCreditSchema,
    formData,
    handler: async ({ orderId, amountCents }) => {
      const viewer = await requireRole("buyer");
      if (backend() === "firebase") {
        const { payments, deps } = await firebaseParts();
        try {
          await payments.applyCredit(deps, { buyerId: viewer.id, orderId, amountKesCents: amountCents });
        } catch (error) {
          revalidatePath(`/buyer/orders/${orderId}`);
          throw error;
        }
        revalidatePath("/", "layout");
        redirect(orderPage(orderId, "credit-applied"));
      }
      const supabase = await createSupabaseServerClient();
      const result = await supabase.rpc("apply_credit", {
        p_order_id: orderId,
        p_amount_kes_cents: amountCents,
      });
      if (result.error) revalidatePath(`/buyer/orders/${orderId}`);
      unwrap("apply credit", result);
      revalidatePath("/", "layout");
      redirect(orderPage(orderId, "credit-applied"));
    },
  });
}
