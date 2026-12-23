import { notFound } from "next/navigation";

import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/features/auth/session";
import { HomeworkRequestView } from "@/features/homework/components/request-view";
import { homeworkRequest, homeworkThread } from "@/features/homework/queries";
import { uuidSchema } from "@/lib/validation";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Homework request" };

export default async function AdminHomeworkRequestPage({ params }: PageProps<"/admin/homework/[id]">) {
  await requireRole("admin");
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) notFound();
  const request = await homeworkRequest(id);
  if (!request) notFound();
  const messages = await homeworkThread(id);
  return (
    <>
      <PageHeader title="Homework request" description="Quote, negotiate and confirm payment." />
      <HomeworkRequestView side="admin" request={request} messages={messages} />
    </>
  );
}
