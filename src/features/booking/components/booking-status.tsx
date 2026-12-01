import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { textLinkStyles } from "@/features/auth/components/auth-card";

import { BOOKING_BLOCKERS, type BookingBlocker } from "../rules";

const NEXT_STEP: Partial<Record<BookingBlocker, { href: "/seller/rates" | "/seller/jobs"; label: string }>> = {
  no_delivery_time: { href: "/seller/rates", label: "Set your delivery time" },
  no_rate: { href: "/seller/rates", label: "Manage your rates" },
  job_limit: { href: "/seller/jobs", label: "Go to your jobs" },
};

/** Why the pool is empty for this checker, and what to do about it. */
export function BookingBlocked({ blocker }: { blocker: BookingBlocker }) {
  const { title, detail } = BOOKING_BLOCKERS[blocker];
  const next = NEXT_STEP[blocker];
  return (
    <Alert tone="info" title={title}>
      <p>{detail}</p>
      {next ? (
        <p className="mt-2">
          <Link href={next.href} className={textLinkStyles}>
            {next.label}
          </Link>
        </p>
      ) : null}
    </Alert>
  );
}
