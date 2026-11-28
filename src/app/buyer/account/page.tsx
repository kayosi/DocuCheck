import Link from "next/link";

import { buttonStyles } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { AccountView } from "@/features/account/components/account-view";
import { requireRole } from "@/features/auth/session";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Account" };

export default async function BuyerAccountPage() {
  const viewer = await requireRole("buyer");
  return (
    <AccountView viewer={viewer}>
      <Card>
        <CardHeader title="Work as a checker" />
        <CardBody>
          <p className="max-w-md text-sm text-ink-muted">
            Apply to check documents for buyers. An administrator reviews every application.
          </p>
          <Link href="/buyer/apply" className={buttonStyles({ variant: "secondary", className: "mt-4" })}>
            Checker application
          </Link>
        </CardBody>
      </Card>
    </AccountView>
  );
}
