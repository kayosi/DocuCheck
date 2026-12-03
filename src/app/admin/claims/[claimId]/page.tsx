import Link from "next/link";
import { notFound } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { DetailList } from "@/components/ui/detail-list";
import { DoneNotice } from "@/components/ui/done-notice";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireRole } from "@/features/auth/session";
import { ResolveClaimForm, type DecisionOption } from "@/features/claims/components/claim-forms";
import { getClaim, listClaimEvents } from "@/features/claims/queries";
import {
  CLAIM_CATEGORY,
  CLAIM_SEVERITY,
  CLAIM_STATUS,
  isStandardCategory,
  OPEN_CLAIM_STATUSES,
} from "@/features/claims/status";
import { orderReference } from "@/features/orders/status";
import { formatDateTime } from "@/lib/dates";
import { uuidSchema } from "@/lib/validation";

import type { Metadata } from "next";
import type { Route } from "next";

export const metadata: Metadata = { title: "Claim" };

function options(claim: NonNullable<Awaited<ReturnType<typeof getClaim>>>): DecisionOption[] {
  if (!claim.seller_id) return [{ value: "close", label: "Close this case" }];
  const result: DecisionOption[] = [
    { value: "reject", label: "Reject the claim: the reports stand" },
    { value: "refund", label: "Uphold and refund as website credit (order not yet completed)" },
    { value: "uphold", label: "Uphold without a refund (completed order; voids an unpaid earning)" },
  ];
  if (isStandardCategory(claim.category)) {
    result.push({ value: "send_back", label: "Send back to the checker for another correction" });
  }
  return result;
}

export default async function AdminClaimPage({
  params,
  searchParams,
}: PageProps<"/admin/claims/[claimId]">) {
  await requireRole("admin");
  const { claimId } = await params;
  if (!uuidSchema.safeParse(claimId).success) notFound();
  const claim = await getClaim(claimId);
  if (!claim) notFound();
  const [events, { done }] = await Promise.all([listClaimEvents(claimId), searchParams]);
  const open = (OPEN_CLAIM_STATUSES as readonly string[]).includes(claim.status);

  return (
    <div className="space-y-6">
      <Link href="/admin/claims" className="inline-block py-1 text-sm font-semibold underline">
        All claims
      </Link>
      <PageHeader
        title={CLAIM_CATEGORY[claim.category]}
        description={claim.orders ? `Order ${orderReference(claim.orders.order_number)}` : "Not about one order"}
      />
      <DoneNotice done={done} />
      <Card>
        <CardBody className="flex flex-wrap gap-2">
          <StatusBadge status={CLAIM_STATUS[claim.status]} />
          <StatusBadge status={CLAIM_SEVERITY[claim.severity]} />
        </CardBody>
      </Card>

      {claim.severity === "serious" && claim.seller_id ? (
        <Alert tone="warning" title="Seller payment is held">
          While this claim is open, the checker&apos;s earning for this order is held, and a
          checker accused of a fake report or a leak stays suspended until you reinstate them from
          the Sellers page.
        </Alert>
      ) : null}

      <Card>
        <CardHeader title="What was reported" />
        <CardBody>
          <DetailList
            items={[
              { label: "Opened (EAT)", value: formatDateTime(claim.opened_at) },
              { label: "Source", value: claim.source === "system" ? "Opened by the system" : "Buyer" },
              { label: "Description", value: <span className="break-words whitespace-pre-wrap">{claim.description}</span> },
              ...(claim.seller_response
                ? [{ label: "Checker's answer", value: <span className="break-words whitespace-pre-wrap">{claim.seller_response}</span> }]
                : []),
              ...(claim.seller_action ? [{ label: "Checker's action", value: claim.seller_action === "corrected" ? "Sent corrected reports" : "Disagreed" }] : []),
              ...(claim.resolution_note ? [{ label: "Decision", value: claim.resolution_note }] : []),
            ]}
          />
          <p className="mt-4 flex flex-wrap gap-4 text-sm font-semibold">
            {claim.order_id ? (
              <>
                <Link className="underline" href={`/admin/orders/${claim.order_id}` as Route}>
                  Open the order
                </Link>
                <Link className="underline" href={`/admin/chats/${claim.order_id}` as Route}>
                  Read the chat
                </Link>
              </>
            ) : null}
            {claim.seller_id ? (
              <Link className="underline" href={`/admin/sellers/${claim.seller_id}` as Route}>
                Open the checker
              </Link>
            ) : null}
          </p>
        </CardBody>
      </Card>

      {open ? (
        <Card>
          <CardHeader title="Decide" />
          <CardBody>
            <ResolveClaimForm claimId={claim.id} options={options(claim)} />
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardHeader title="History" />
        <CardBody>
          <ol className="space-y-3">
            {events.map((event) => (
              <li key={event.id}>
                <p className="flex flex-wrap justify-between gap-x-4">
                  <span className="font-semibold">
                    {event.event} <span className="font-normal text-ink-muted">({event.actor_role})</span>
                  </span>
                  <time dateTime={event.created_at} className="text-sm text-ink-muted">
                    {formatDateTime(event.created_at)}
                  </time>
                </p>
                {event.note ? <p className="break-words whitespace-pre-wrap text-ink-muted">{event.note}</p> : null}
              </li>
            ))}
          </ol>
        </CardBody>
      </Card>
    </div>
  );
}
