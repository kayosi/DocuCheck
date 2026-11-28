import { Alert } from "@/components/ui/alert";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { DetailList } from "@/components/ui/detail-list";
import type { listPaymentMethods } from "@/features/pricing/queries";

type Method = Awaited<ReturnType<typeof listPaymentMethods>>[number];

export function PaymentInstructions({
  reference,
  amounts,
  methods,
}: {
  reference: string;
  /** What is still owed, formatted, in each currency. */
  amounts: Record<Method["currency"], string>;
  methods: Method[];
}) {
  return (
    <Card>
      <CardHeader
        title="How to pay"
        description={
          methods.length > 1
            ? "Pay once, using one of these methods."
            : "Pay the exact amount below."
        }
      />
      <CardBody className="space-y-5">
        {methods.length === 0 ? (
          <Alert tone="warning" title="Payment details are not available">
            Do not send money until they appear here.
          </Alert>
        ) : (
          methods.map((method) => (
            <section key={method.id} className="rounded-control border border-line p-4">
              <h3 className="font-semibold">{method.name}</h3>
              <p className="mt-1 text-2xl font-semibold tabular-nums">
                {amounts[method.currency]}
              </p>
              <div className="mt-3">
                <DetailList
                  items={[
                    {
                      label: "Send to",
                      value: <span className="font-semibold break-all">{method.receiver}</span>,
                    },
                    { label: "Order reference", value: reference },
                    ...(method.instructions
                      ? [{ label: "Instructions", value: method.instructions }]
                      : []),
                  ]}
                />
              </div>
            </section>
          ))
        )}
        <p className="text-sm text-ink-muted">
          Keep your transaction ID. Your file is released to a checker only after the payment
          is confirmed against the payment provider&apos;s records. A screenshot alone is not
          proof of payment.
        </p>
      </CardBody>
    </Card>
  );
}
