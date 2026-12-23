import Link from "next/link";

import { AutoRefresh } from "@/components/ui/auto-refresh";
import { buttonStyles } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { DetailList } from "@/components/ui/detail-list";
import { formatDateTime } from "@/lib/dates";

import { formatAmount, RETENTION_DAYS } from "../rules";

import { HomeworkActions } from "./actions-panel";
import { HomeworkStatusBadge } from "./status-badge";
import { HomeworkThread, type ThreadMessage } from "./thread";

import type { ReactNode } from "react";

type Request = {
  id: string;
  buyer_name: string;
  status: string;
  notes: string | null;
  due_at: string;
  currency: string;
  agreed_cents: number | null;
  paid_at: string | null;
  paid_cents: number | null;
  paid_method: string | null;
  paid_reference: string | null;
  closed_reason: string | null;
  file_name: string | null;
  file_scan_status: string | null;
  has_file: boolean;
};

/** One request and its chat, for the buyer or for an administrator. */
export function HomeworkRequestView({
  side,
  request,
  messages,
  paymentInfo,
}: {
  side: "buyer" | "admin";
  request: Request;
  messages: ThreadMessage[];
  paymentInfo?: ReactNode;
}) {
  const offers = messages.filter((m) => m.kind === "offer");
  const lastOffer = offers.at(-1);
  const claim = messages.findLast((m) => m.kind === "payment");
  const details = [
    ...(side === "admin" ? [{ label: "Client", value: request.buyer_name }] : []),
    { label: "Needed by", value: formatDateTime(request.due_at) },
    ...(request.agreed_cents
      ? [{ label: "Agreed price", value: formatAmount(request.agreed_cents, request.currency) }]
      : []),
    ...(request.paid_at
      ? [
          { label: "Paid", value: formatDateTime(request.paid_at) },
          { label: "Payment", value: `${request.paid_method}, ID ${request.paid_reference}` },
        ]
      : []),
    ...(request.closed_reason ? [{ label: "Closed because", value: request.closed_reason }] : []),
    {
      label: "File",
      value: request.has_file ? (
        side === "admin" ? (
          <span>
            <Link
              prefetch={false}
              href={`/api/homework/${request.id}/file`}
              className="font-semibold underline"
            >
              {request.file_name}
            </Link>
            {request.file_scan_status === "infected" ? " (failed the security scan)" : ""}
          </span>
        ) : (
          request.file_name
        )
      ) : (
        "None"
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <AutoRefresh seconds={10} />
      <Card>
        <CardHeader title="Request" action={<HomeworkStatusBadge status={request.status} />} />
        <CardBody className="space-y-4">
          <DetailList items={details} />
          {request.notes ? (
            <div>
              <p className="text-sm font-semibold text-ink-muted">Notes</p>
              <p className="break-words whitespace-pre-wrap">{request.notes}</p>
            </div>
          ) : null}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Conversation"
          description={`Only you and our team can see this. It is deleted after ${RETENTION_DAYS} days without activity.`}
        />
        <CardBody className="space-y-6">
          <HomeworkThread messages={messages} currency={request.currency} viewer={side} />
          <HomeworkActions
            side={side}
            id={request.id}
            status={request.status}
            currency={request.currency}
            latestOffer={
              lastOffer ? { cents: lastOffer.amount_cents ?? 0, fromAdmin: lastOffer.from_admin } : null
            }
            agreedCents={request.agreed_cents}
            claim={
              claim?.payment_method && claim.payment_reference
                ? { method: claim.payment_method, reference: claim.payment_reference }
                : null
            }
            paymentInfo={paymentInfo}
          />
        </CardBody>
      </Card>
      <Link
        href={side === "admin" ? "/admin/homework" : "/buyer/homework"}
        className={buttonStyles({ variant: "ghost" })}
      >
        Back to the list
      </Link>
    </div>
  );
}
