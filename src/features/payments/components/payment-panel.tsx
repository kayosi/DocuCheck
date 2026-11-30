import { Alert } from "@/components/ui/alert";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { DetailList } from "@/components/ui/detail-list";
import { publicEnv } from "@/lib/env/public";
import { formatDateTime } from "@/lib/dates";
import { formatKes } from "@/lib/money";

import { formatAmount } from "../format";
import { splitInstructions } from "../instructions";
import type { listBuyerPayments, listPaymentRequests } from "../queries";
import { ApplyCreditForm, RecheckButton, WithdrawPayment } from "./payment-buttons";
import { SubmitPaymentForm } from "./submit-payment-form";

type Payment = Awaited<ReturnType<typeof listBuyerPayments>>[number];
type Request = Awaited<ReturnType<typeof listPaymentRequests>>[number];

/** Everything a buyer can do about paying one order that still owes money. */
export function PaymentPanel({
  orderId,
  reference,
  outstandingCents,
  creditCents,
  requests,
  pending,
  automatic,
  pastDeadline,
  unresolvedMismatch,
}: {
  orderId: string;
  reference: string;
  outstandingCents: number;
  creditCents: number;
  requests: Request[];
  pending: Payment | undefined;
  /** Whether a pending payment to a Binance account is confirmed without a person. */
  automatic: boolean;
  pastDeadline: boolean;
  /** The last payment did not match, and no credit has come of it yet. */
  unresolvedMismatch: boolean;
}) {
  if (pending) {
    return (
      <Card>
        <CardHeader
          title="Checking your payment"
          description="Do not pay again. Your file is released once the payment is confirmed."
        />
        <CardBody className="space-y-5">
          <DetailList
            items={[
              {
                label: "Transaction ID",
                value: <span className="break-all">{pending.provider_transaction_id}</span>,
              },
              {
                label: "Amount asked",
                value: formatAmount(pending.currency, pending.expected_amount),
              },
              { label: "Sent", value: `${formatDateTime(pending.created_at)} (EAT)` },
              {
                label: "Screenshot",
                value: pending.evidence_storage_path ? "Attached" : "Not attached",
              },
            ]}
          />
          <p className="text-sm text-ink-muted">
            {automatic
              ? "This is usually confirmed within a few minutes. If it is not, our team will look at it."
              : "Our team confirms this payment against the receiving account."}
          </p>
          <div className="flex flex-wrap items-start gap-3">
            {automatic ? <RecheckButton orderId={orderId} paymentId={pending.id} /> : null}
            <WithdrawPayment orderId={orderId} paymentId={pending.id} />
          </div>
        </CardBody>
      </Card>
    );
  }

  const { current, earlier } = splitInstructions(requests, outstandingCents);
  const spend = Math.min(creditCents, outstandingCents);
  const choices = [
    ...current.map((r) => ({
      requestId: r.id,
      label: `${r.method_name}: ${formatAmount(r.currency, r.amount)}`,
    })),
    ...earlier.map((r) => ({
      requestId: r.id,
      label: `Earlier details, ${r.method_name} to ${r.receiver}: ${formatAmount(r.currency, r.amount)}`,
    })),
  ];

  return (
    <>
      {unresolvedMismatch ? (
        <Alert tone="warning" title="Your last payment did not match">
          Do not send the same money again. We review what was received and can return it as
          website credit, which then appears here.
        </Alert>
      ) : null}
      {spend > 0 && !pastDeadline ? (
        <Card>
          <CardHeader
            title="Use your website credit"
            description={`You have ${formatKes(creditCents)}.`}
          />
          <CardBody className="space-y-3">
            {spend < outstandingCents ? (
              <p>
                {formatKes(outstandingCents - spend)} will remain to pay. Apply credit before
                you send any money, because it changes the amount.
              </p>
            ) : (
              <p>Your credit covers this order. Nothing else needs to be sent.</p>
            )}
            <ApplyCreditForm
              orderId={orderId}
              amountCents={spend}
              label={`Use ${formatKes(spend)} credit`}
            />
          </CardBody>
        </Card>
      ) : null}

      {!pastDeadline ? (
        <Card>
          <CardHeader
            title="How to pay"
            description={
              current.length > 1
                ? "Pay once, using one of these methods."
                : "Pay the exact amount below."
            }
          />
          <CardBody className="space-y-5">
            {current.length === 0 ? (
              <Alert tone="warning" title="Payment details are not available">
                Do not send money until they appear here.
              </Alert>
            ) : (
              current.map((request) => (
                <section key={request.id} className="rounded-control border border-line p-4">
                  <h3 className="font-semibold">{request.method_name}</h3>
                  <p className="mt-1 text-2xl font-semibold tabular-nums">
                    {formatAmount(request.currency, request.amount)}
                  </p>
                  <div className="mt-3">
                    <DetailList
                      items={[
                        {
                          label:
                            request.provider === "binance_pay" ? "Send to Binance ID" : "Send to",
                          value: (
                            <span className="font-semibold break-all select-all">
                              {request.receiver}
                            </span>
                          ),
                        },
                        { label: "Order reference", value: reference },
                        ...(request.instructions
                          ? [{ label: "Instructions", value: request.instructions }]
                          : []),
                      ]}
                    />
                  </div>
                </section>
              ))
            )}
            <p className="text-sm text-ink-muted">
              Send exactly this amount. A different amount cannot be matched to your order.
            </p>
          </CardBody>
        </Card>
      ) : null}

      {choices.length > 0 ? (
        <Card>
          <CardHeader
            title={pastDeadline ? "Report a payment you already made" : "After you pay"}
            description={
              pastDeadline
                ? "The deadline has passed. A confirmed payment is returned to you as website credit."
                : "Send us the transaction ID so we can confirm it."
            }
          />
          <CardBody>
            <SubmitPaymentForm
              orderId={orderId}
              choices={choices}
              apiKey={publicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}
            />
          </CardBody>
        </Card>
      ) : null}
    </>
  );
}
