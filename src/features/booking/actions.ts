"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireRole } from "@/features/auth/session";
import { backend } from "@/lib/backend";
import type { ActionState } from "@/lib/action-state";
import { runFormAction } from "@/lib/action";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { runDeadlineSweep } from "./deadlines.server";
import {
  bookJobSchema,
  documentScanSchema,
  releaseOrderSchema,
  setBookingSchema,
} from "./schemas";

// Each checks the role here, and the database function it calls checks the
// caller again using their verified session.

export async function bookJobAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return runFormAction({
    name: "booking.book",
    schema: bookJobSchema,
    formData,
    handler: async ({ orderId, rateId, minutes }) => {
      const viewer = await requireRole("seller");
      // Frees a job of their own that has run out of time before counting them.
      await runDeadlineSweep();
      if (backend() === "firebase") {
        const [{ bookOrder }, { orderDeps }] = await Promise.all([
          import("../orders-firebase/engine"),
          import("../orders-firebase/runtime"),
        ]);
        await bookOrder(orderDeps(), { sellerId: viewer.id, orderId, rateId, deliveryMinutes: minutes });
        revalidatePath("/", "layout");
        redirect(`/seller/jobs/${orderId}?done=booked`);
      }
      const supabase = await createSupabaseServerClient();
      const result = await supabase.rpc("book_order", {
        p_order_id: orderId,
        p_rate_id: rateId,
        p_delivery_minutes: minutes,
      });
      // The page is not reloaded on a refusal: that could remove the job, and
      // with it the explanation. The dialog reloads the list when closed.
      unwrap("book order", result);
      revalidatePath("/", "layout");
      redirect(`/seller/jobs/${orderId}?done=booked`);
    },
  });
}

export async function setBookingAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "booking.set_open",
    schema: setBookingSchema,
    formData,
    handler: async ({ open }) => {
      const admin = await requireRole("admin");
      if (backend() === "firebase") {
        const [{ setBooking }, { orderDeps }] = await Promise.all([import("../orders-firebase/admin-orders"), import("../orders-firebase/runtime")]);
        await setBooking(orderDeps(), { adminId: admin.id, open: open === "true" });
      } else {
      const supabase = await createSupabaseServerClient();
      unwrap(
        "set booking",
        await supabase.rpc("admin_set_booking", { p_open: open === "true" }),
      );
      }
      revalidatePath("/", "layout");
      return {
        status: "success",
        message: open === "true" ? "Booking is open." : "Booking is paused.",
      };
    },
  });
}

export async function releaseOrderAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "booking.release",
    schema: releaseOrderSchema,
    formData,
    handler: async ({ orderId, note }) => {
      const admin = await requireRole("admin");
      if (backend() === "firebase") {
        const [{ adminReleaseOrder }, { orderDeps }] = await Promise.all([import("../orders-firebase/admin-orders"), import("../orders-firebase/runtime")]);
        try {
          await adminReleaseOrder(orderDeps(), { adminId: admin.id, orderId, note });
        } catch (error) {
          revalidatePath(`/admin/orders/${orderId}`);
          throw error;
        }
        revalidatePath("/", "layout");
        redirect(`/admin/orders/${orderId}?done=released`);
      }
      const supabase = await createSupabaseServerClient();
      const result = await supabase.rpc("admin_release_order", {
        p_order_id: orderId,
        p_reason: note,
      });
      if (result.error) revalidatePath(`/admin/orders/${orderId}`);
      unwrap("release order", result);
      revalidatePath("/", "layout");
      redirect(`/admin/orders/${orderId}?done=released`);
    },
  });
}

export async function recordScanAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "booking.record_scan",
    schema: documentScanSchema,
    formData,
    handler: async ({ orderId, documentId, result, note }) => {
      const admin = await requireRole("admin");
      if (backend() === "firebase") {
        const [{ adminRecordDocumentScan }, { reportDeps }] = await Promise.all([
          import("../orders-firebase/reports"),
          import("../orders-firebase/runtime"),
        ]);
        await adminRecordDocumentScan(reportDeps(), { adminId: admin.id, documentId, clean: result === "clean", note });
        revalidatePath("/", "layout");
        redirect(`/admin/orders/${orderId}?done=scan-${result}`);
      }
      const supabase = await createSupabaseServerClient();
      const response = await supabase.rpc("admin_record_document_scan", {
        p_document_id: documentId,
        p_clean: result === "clean",
        p_note: note,
      });
      if (response.error) revalidatePath(`/admin/orders/${orderId}`);
      unwrap("record document scan", response);
      revalidatePath("/", "layout");
      redirect(`/admin/orders/${orderId}?done=scan-${result}`);
    },
  });
}
