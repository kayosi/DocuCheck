import Image from "next/image";
import Link from "next/link";

import { cn } from "@/lib/cn";

import type { Route } from "next";

/** The logo mark and name. Use tone="light" on a navy background. */
export function Brand({
  href = "/",
  className,
  tone = "dark",
}: {
  href?: Route;
  className?: string;
  tone?: "dark" | "light";
}) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex min-h-11 items-center gap-2.5 whitespace-nowrap text-sm font-bold sm:text-base",
        tone === "light" ? "text-white focus-visible:outline-gold" : "text-brand",
        className,
      )}
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-control bg-brand">
        <Image src="/logo-mark.png" alt="" width={22} height={22} priority />
      </span>
      Academic Tools Hub
    </Link>
  );
}
