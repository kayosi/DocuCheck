import { notFound } from "next/navigation";

import { PageHeader } from "@/components/ui/page-header";

import { DesignSystemGallery } from "./gallery";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Design system", robots: { index: false } };

/** A reference for developers. Not available in production builds. */
export default function DesignSystemPage() {
  if (process.env.NODE_ENV === "production") notFound();

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <PageHeader
        title="Design system"
        description="Development fixtures only. Nothing on this page is real data."
      />
      <DesignSystemGallery />
    </main>
  );
}
