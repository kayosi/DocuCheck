"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireRole } from "@/features/auth/session";
import { runFormAction } from "@/lib/action";
import type { ActionState } from "@/lib/action-state";

import { cancelOrderSchema,placeOrderSchema } from "./schemas";

export async function placeOrderAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "orders.place",
    schema: placeOrderSchema,
    formData,
    handler: async (input) => {
      const viewer = await requireRole("buyer");
      const [{ placeOrder }, { orderDeps }] = await Promise.all([
        import("../orders-firebase/engine"),
        import("../orders-firebase/runtime"),
      ]);
      let orderId: string;
      try {
        orderId = await placeOrder(orderDeps(), { buyerId: viewer.id, ...input });
      } catch (error) {
        // A refusal often means prices changed: show the current ones.
        revalidatePath("/buyer/orders/new");
        throw error;
      }
      revalidatePath("/", "layout");
      redirect(`/buyer/orders/${orderId}?done=placed`);
    },
  });
}

export async function cancelOrderAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runFormAction({
    name: "orders.cancel",
    schema: cancelOrderSchema,
    formData,
    handler: async ({ orderId }) => {
      const viewer = await requireRole("buyer");
      const [{ buyerCancelOrder }, { orderDeps }] = await Promise.all([
        import("../orders-firebase/engine"),
        import("../orders-firebase/runtime"),
      ]);
      try {
        await buyerCancelOrder(orderDeps(), viewer.id, orderId);
      } catch (error) {
        revalidatePath(`/buyer/orders/${orderId}`);
        throw error;
      }
      revalidatePath("/", "layout");
      redirect(`/buyer/orders/${orderId}?done=cancelled`);
    },
  });
}
