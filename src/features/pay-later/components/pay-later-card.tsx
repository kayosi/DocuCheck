import { Alert } from "@/components/ui/alert";
import { Card, CardBody, CardHeader } from "@/components/ui/card";

import type { getBuyerPayLater } from "../queries";
import { UsePayLaterForm } from "./pay-later-forms";

type Standing = NonNullable<Awaited<ReturnType<typeof getBuyerPayLater>>>;

/** Offered on an unpaid order. Says nothing to a buyer who was never approved. */
export function PayLaterCard({ orderId, standing }: { orderId: string; standing: Standing | null }) {
  if (!standing || standing.status === "none") return null;

  if (standing.status === "suspended") {
    return (
      <Alert tone="warning" title="Pay later is suspended">
        A payment was late. Pay your unpaid orders to ask for pay later again.
      </Alert>
    );
  }
  if (standing.status === "revoked") return null;

  const blocked =
    standing.overdue > 0
      ? "Pay your overdue orders before using pay later."
      : standing.unpaid >= standing.max_unpaid
        ? `You have ${standing.unpaid} unpaid orders. Pay one before sending another.`
        : null;

  return (
    <Card>
      <CardHeader
        title="Pay later"
        description="Send this file to checkers now and pay within one hour after your reports are delivered."
      />
      <CardBody className="space-y-3">
        <p className="text-sm text-ink-muted">
          Unpaid orders: {standing.unpaid} of {standing.max_unpaid}. A late payment suspends pay
          later.
        </p>
        {blocked ? <Alert tone="warning">{blocked}</Alert> : <UsePayLaterForm orderId={orderId} />}
      </CardBody>
    </Card>
  );
}
