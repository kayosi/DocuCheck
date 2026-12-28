"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireRole } from "@/features/auth/session";
import { runPaymentCheck } from "@/features/payments/verification.server";
import type { ActionState } from "@/lib/action-state";
import { runFormAction } from "@/lib/action";
import { backend } from "@/lib/backend";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import {
  adjustCreditSchema,
  adminCancelOrderSchema,
  cashRefundSchema,
  confirmFromRecordSchema,
  confirmPaymentSchema,
  creditRecordSchema,
  dismissMismatchSchema,
  receiptSchema,
  rejectPaymentSchema,
} from "./schemas";
import type { Route } from "next";

// Administrator money actions. Each database function checks the administrator,
// makes the change, posts it to the ledger and writes the audit entry together.

const CONFIRM_RESULTS: Record<string, string> = {
  released: "payment-released",
  settled: "payment-settled",
  cancelled_late: "payment-late",
  mismatch: "payment-mismatch",
  already_used: "payment-used",
};

/** Shows the current record whether the change worked or was refused. */
function finish(path: string, done: string): never {
  revalidatePath("/", "layout");
  redirect(`${path}?done=${done}` as Route);
}

const paymentPath = (id: string) => `/admin/payments/${id}`;
const buyerPath = (id: string) => `/admin/finance/credit/${id}`;

async function firebaseParts() {
  const [payments, { orderDeps }] = await Promise.all([
    import("../orders-firebase/payments"),
    import("../orders-firebase/runtime"),
  ]);
  return { payments, deps: orderDeps() };
}

/** Runs a Firestore administrator step; a refusal shows the current record. */
async function firebaseStep<T>(paymentId: string, step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (error) {
    revalidatePath(paymentPath(paymentId));
    throw error;
  }
}

async function creditParts() {
  const [credit, { orderDeps }] = await Promise.all([
    import("../orders-firebase/credit-admin"),
    import("../orders-firebase/runtime"),
  ]);
  return { credit, deps: orderDeps() };
}

async function confirm(
  paymentId: string,
  args: {
    p_currency?: "KES" | "USDT";
    p_amount?: number;
    p_receiver?: string;
    p_paid_at?: string;
    p_record_mismatch: boolean;
  },
): Promise<never> {
  if (backend() === "firebase") {
    const { payments, deps } = await firebaseParts();
    const adminId = (await requireRole("admin")).id;
    const details =
      args.p_amount === undefined
        ? undefined
        : {
            currency: args.p_currency as string,
            amount: args.p_amount as unknown as string,
            receiver: args.p_receiver as string,
            paidAt: args.p_paid_at as string,
          };
    const outcome = await firebaseStep(paymentId, () =>
      payments.adminConfirmPayment(deps, {
        adminId,
        paymentId,
        details,
        recordMismatch: args.p_record_mismatch,
      }),
    );
    finish(paymentPath(paymentId), CONFIRM_RESULTS[outcome] ?? "payment-released");
  }
  const supabase = await createSupabaseServerClient();
  const result = await supabase.rpc("admin_confirm_payment", {
    p_payment_id: paymentId,
    ...args,
  });
  if (result.error) revalidatePath(paymentPath(paymentId));
  const outcome = unwrap("confirm payment", result);
  finish(paymentPath(paymentId), CONFIRM_RESULTS[outcome] ?? "payment-released");
}

/** Confirms against a record already on file, without retyping it. */
export async function confirmFromRecordAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "finance.confirm_from_record",
    schema: confirmFromRecordSchema,
    formData,
    handler: async ({ paymentId, recordMismatch }) => {
      await requireRole("admin");
      return confirm(paymentId, { p_record_mismatch: recordMismatch });
    },
  });
}

/** Confirms from what the administrator reads in the receiving account. */
export async function confirmPaymentAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "finance.confirm_payment",
    schema: confirmPaymentSchema,
    formData,
    handler: async (input) => {
      await requireRole("admin");
      return confirm(input.paymentId, {
        p_currency: input.currency,
        // Text, so PostgreSQL reads every decimal exactly.
        p_amount: input.amount as unknown as number,
        p_receiver:
          input.receiverChoice === "expected" ? input.expectedReceiver : input.otherReceiver,
        p_paid_at: input.paidAt,
        p_record_mismatch: input.recordMismatch,
      });
    },
  });
}

export async function rejectPaymentAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "finance.reject_payment",
    schema: rejectPaymentSchema,
    formData,
    handler: async ({ paymentId, reason }) => {
      const admin = await requireRole("admin");
      if (backend() === "firebase") {
        const { payments, deps } = await firebaseParts();
        await firebaseStep(paymentId, () =>
          payments.adminRejectPayment(deps, { adminId: admin.id, paymentId, reason }),
        );
        finish(paymentPath(paymentId), "payment-rejected");
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "reject payment",
        await supabase.rpc("admin_reject_payment", {
          p_payment_id: paymentId,
          p_reason: reason,
        }),
      );
      finish(paymentPath(paymentId), "payment-rejected");
    },
  });
}

export async function dismissMismatchAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "finance.dismiss_mismatch",
    schema: dismissMismatchSchema,
    formData,
    handler: async ({ paymentId, note }) => {
      const admin = await requireRole("admin");
      if (backend() === "firebase") {
        const { payments, deps } = await firebaseParts();
        await firebaseStep(paymentId, () =>
          payments.adminDismissMismatch(deps, { adminId: admin.id, paymentId, note }),
        );
        finish(paymentPath(paymentId), "mismatch-closed");
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "close mismatch",
        await supabase.rpc("admin_dismiss_mismatch", {
          p_payment_id: paymentId,
          p_note: note,
        }),
      );
      finish(paymentPath(paymentId), "mismatch-closed");
    },
  });
}

export async function creditRecordAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "finance.credit_record",
    schema: creditRecordSchema,
    formData,
    handler: async ({ recordId, buyerId, note }) => {
      const admin = await requireRole("admin");
      if (backend() === "firebase") {
        const { credit, deps } = await creditParts();
        await credit.adminCreditRecord(deps, { adminId: admin.id, recordId, buyerId, note });
        finish(buyerPath(buyerId), "record-credited");
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "credit record",
        await supabase.rpc("admin_credit_record", {
          p_record_id: recordId,
          p_buyer_id: buyerId,
          p_note: note,
        }),
      );
      finish(buyerPath(buyerId), "record-credited");
    },
  });
}

export async function recordReceiptAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "finance.record_receipt",
    schema: receiptSchema,
    formData,
    handler: async (input) => {
      const admin = await requireRole("admin");
      if (backend() === "firebase") {
        const { credit, deps } = await creditParts();
        await credit.adminRecordReceipt(deps, {
          adminId: admin.id,
          buyerId: input.buyerId,
          receipt: {
            transactionId: input.transactionId,
            currency: input.currency,
            amount: input.amount,
            receiver: input.receiver,
            paidAt: input.paidAt,
          },
          note: input.note,
        });
        finish(buyerPath(input.buyerId), "record-credited");
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "record receipt",
        await supabase.rpc("admin_record_receipt", {
          p_buyer_id: input.buyerId,
          p_transaction_id: input.transactionId,
          p_currency: input.currency,
          p_amount: input.amount as unknown as number,
          p_receiver: input.receiver,
          p_paid_at: input.paidAt,
          p_note: input.note,
        }),
      );
      finish(buyerPath(input.buyerId), "record-credited");
    },
  });
}

export async function adjustCreditAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "finance.adjust_credit",
    schema: adjustCreditSchema,
    formData,
    handler: async ({ buyerId, requestId, direction, amount, note }) => {
      const admin = await requireRole("admin");
      if (backend() === "firebase") {
        const { credit, deps } = await creditParts();
        await credit.adminAdjustCredit(deps, {
          adminId: admin.id,
          buyerId,
          amountKesCents: direction === "add" ? amount : -amount,
          note,
          requestId,
        });
        finish(buyerPath(buyerId), "credit-adjusted");
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "adjust credit",
        await supabase.rpc("admin_adjust_credit", {
          p_buyer_id: buyerId,
          p_amount_kes_cents: direction === "add" ? amount : -amount,
          p_note: note,
          p_request_id: requestId,
        }),
      );
      finish(buyerPath(buyerId), "credit-adjusted");
    },
  });
}

export async function recordCashRefundAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "finance.record_cash_refund",
    schema: cashRefundSchema,
    formData,
    handler: async (input) => {
      const admin = await requireRole("admin");
      if (backend() === "firebase") {
        const { credit, deps } = await creditParts();
        await credit.adminRecordCashRefund(deps, {
          adminId: admin.id,
          buyerId: input.buyerId,
          amountKesCents: input.amount,
          method: input.method,
          reference: input.reference,
          note: input.note,
          requestId: input.requestId,
        });
        finish(buyerPath(input.buyerId), "refund-recorded");
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "record cash refund",
        await supabase.rpc("admin_record_cash_refund", {
          p_buyer_id: input.buyerId,
          p_amount_kes_cents: input.amount,
          p_method: input.method,
          p_external_reference: input.reference,
          p_note: input.note,
          p_request_id: input.requestId,
        }),
      );
      finish(buyerPath(input.buyerId), "refund-recorded");
    },
  });
}

export async function adminCancelOrderAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "finance.cancel_order",
    schema: adminCancelOrderSchema,
    formData,
    handler: async ({ orderId, reason }) => {
      const admin = await requireRole("admin");
      if (backend() === "firebase") {
        const { credit, deps } = await creditParts();
        await credit.adminCancelOrder(deps, { adminId: admin.id, orderId, reason });
        finish(`/admin/orders/${orderId}`, "order-cancelled");
      }
      const supabase = await createSupabaseServerClient();
      unwrap(
        "cancel order",
        await supabase.rpc("admin_cancel_order", { p_order_id: orderId, p_reason: reason }),
      );
      finish(`/admin/orders/${orderId}`, "order-cancelled");
    },
  });
}

export async function checkProviderAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "finance.check_provider",
    schema: z.object({}),
    formData,
    handler: async () => {
      await requireRole("admin");
      const summary = await runPaymentCheck();
      revalidatePath("/", "layout");
      if (!summary || summary.sync === "failed") {
        return {
          status: "error",
          message: summary?.message ?? "The check did not run. See the server logs.",
        };
      }
      if (summary.mode === "manual") {
        return { status: "error", message: "Automatic checking is switched off." };
      }
      const released = Object.values(summary.outcomes).filter((o) => o === "released").length;
      const messages = {
        not_needed: "No payments are waiting for Binance.",
        skipped: "Binance was checked a few seconds ago. Try again shortly.",
        partial: summary.message ?? "Part of the history was read.",
        done: `Read ${summary.records} incoming records. ${released} orders released.`,
      };
      return { status: "success", message: messages[summary.sync] };
    },
  });
}
