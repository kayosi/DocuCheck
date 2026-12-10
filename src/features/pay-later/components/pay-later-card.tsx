import { Alert } from "@/components/ui/alert";
import { Card, CardBody, CardHeader } from "@/components/ui/card";

import type { getBuyerPayLater, getPayLaterRequestState } from "../queries";
import { RequestPayLaterForm, UsePayLaterForm } from "./pay-later-forms";

type Standing = NonNullable<Awaited<ReturnType<typeof getBuyerPayLater>>>;
type RequestState = NonNullable<Awaited<ReturnType<typeof getPayLaterRequestState>>>;

function AskForPayLater({ request }: { request: RequestState | null }) {
  if (!request) return null;
  if (request.is_open) {
    return (
      <Alert tone="info" title="Pay later request sent">
        The administrator will decide soon. You can pay for this order now in the meantime.
      </Alert>
    );
  }
  if (!request.can_request) {
    // Before a first paid order there is nothing to ask for yet, so stay quiet.
    return request.declined_note ? (
      <Alert tone="info" title="Pay later was not approved">
        {request.declined_note}
        {request.blocked_reason ? ` ${request.blocked_reason}.` : ""}
      </Alert>
    ) : null;
  }
  return (
    <Card>
      <CardHeader
        title="Pay later"
        description="As a repeat buyer you can ask to send files now and pay within one hour after delivery."
      />
      <CardBody className="space-y-3">
        {request.declined_note ? <Alert tone="info">Last answer: {request.declined_note}</Alert> : null}
        <RequestPayLaterForm />
      </CardBody>
    </Card>
  );
}

/** Offered on an unpaid order. */
export function PayLaterCard({
  orderId,
  standing,
  request,
}: {
  orderId: string;
  standing: Standing | null;
  request: RequestState | null;
}) {
  if (!standing || standing.status === "none" || standing.status === "revoked") {
    return <AskForPayLater request={request} />;
  }

  if (standing.status === "suspended") {
    return (
      <Alert tone="warning" title="Pay later is suspended">
        A payment was late. Pay your unpaid orders, then ask for pay later again.
      </Alert>
    );
  }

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
