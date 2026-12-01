"use client";

import { Menu } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Dialog } from "@/components/ui/dialog";

import { NavLinks } from "./nav-links";
import type { NavItem } from "./navigation";

export function MobileNav({
  items,
  unread,
  footer,
}: {
  items: NavItem[];
  unread: number;
  footer: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="grid size-11 place-items-center rounded-control hover:bg-canvas lg:hidden"
      >
        <Menu aria-hidden className="size-6" />
        <span className="sr-only">Open menu</span>
      </button>
      <Dialog variant="drawer" title="Menu" open={open} onClose={() => setOpen(false)}>
        <nav aria-label="Main">
          <NavLinks items={items} unread={unread} onNavigate={() => setOpen(false)} />
        </nav>
        <div className="mt-6 border-t border-line pt-4">{footer}</div>
      </Dialog>
    </>
  );
}
