import Link from "next/link";

import { cn } from "@/lib/cn";

import type { Route } from "next";

export function Brand({ href = "/", className }: { href?: Route; className?: string }) {
  return (
    <Link
      href={href}
      className={cn("inline-flex min-h-11 items-center font-serif text-xl font-bold", className)}
    >
      <span className="marked">DocuCheck</span>
    </Link>
  );
}
