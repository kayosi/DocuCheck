import type { Database } from "@/lib/supabase/database.types";

export type Permission = { label: string; allowed: boolean; detail: string };

type Checker = {
  status: Database["public"]["Enums"]["seller_status"];
  deliveryMinutes: number | null;
  approvedRates: number;
};

/**
 * What an approved checker may do right now, for display. The server actions and
 * database functions enforce the same rules independently.
 */
export function sellerPermissions({
  status,
  deliveryMinutes,
  approvedRates,
}: Checker): Permission[] {
  const active = status === "active";
  const missing = [
    approvedRates === 0 ? "an approved rate" : null,
    deliveryMinutes === null ? "a delivery time" : null,
  ].filter(Boolean);

  return [
    {
      label: "Propose rates and set your delivery time",
      allowed: active,
      detail: active ? "Rate changes apply after approval." : "Blocked while suspended.",
    },
    {
      label: "Book files and open documents",
      allowed: active && missing.length === 0,
      detail: !active
        ? "Blocked while suspended."
        : missing.length > 0
          ? `You still need ${missing.join(" and ")}.`
          : "You meet the requirements. The work pool is not open yet.",
    },
    {
      label: "View your earnings and payouts",
      allowed: true,
      detail: "Always available to you.",
    },
  ];
}
