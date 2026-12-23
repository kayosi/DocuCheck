import { notFound } from "next/navigation";

import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/features/auth/session";
import { HomeworkRequestView } from "@/features/homework/components/request-view";
import { homeworkRequest, homeworkThread } from "@/features/homework/queries";
import { listPaymentMethods } from "@/features/pricing/queries";
import { uuidSchema } from "@/lib/validation";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Homework request" };

export default async function BuyerHomeworkRequestPage({ params }: PageProps<"/buyer/homework/[id]">) {
  await requireRole("buyer");
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) notFound();
  const request = await homeworkRequest(id);
  if (!request) notFound();
  const [messages, methods] = await Promise.all([
    homeworkThread(id),
    request.status === "agreed" ? listPaymentMethods() : Promise.resolve([]),
  ]);
  const usable = methods.filter((m) => m.currency === request.currency);
  return (
    <>
      <PageHeader title="Homework request" description="Chat with our team and agree a price." />
      <HomeworkRequestView
        side="buyer"
        request={request}
        messages={messages}
        paymentInfo={
          usable.length > 0 ? (
            <ul className="space-y-2 text-sm">
              {usable.map((m) => (
                <li key={m.id} className="rounded-control bg-canvas p-3">
                  <p className="font-semibold">{m.name}</p>
                  <p className="break-all">{m.receiver}</p>
                  {m.instructions ? <p className="text-ink-muted">{m.instructions}</p> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-muted">
              Ask our team in the chat how to pay in {request.currency}.
            </p>
          )
        }
      />
    </>
  );
}
