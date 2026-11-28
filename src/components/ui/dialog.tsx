"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";

import { cn } from "@/lib/cn";

type DialogProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** "drawer" slides in from the left edge, for navigation on small screens. */
  variant?: "center" | "drawer";
};

/**
 * Built on the native dialog element, which traps focus, closes on Escape and
 * returns focus to the control that opened it.
 */
export function Dialog({ open, onClose, title, children, variant = "center" }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        // Clicks on the backdrop target the dialog element itself.
        if (event.target === ref.current) onClose();
      }}
      className={cn(
        "bg-surface p-0 text-ink backdrop:bg-ink/50",
        variant === "center"
          ? "m-auto w-[min(32rem,calc(100vw-2rem))] rounded-surface"
          : "m-0 h-dvh max-h-none w-[min(20rem,85vw)]",
      )}
    >
      <div className="flex min-h-full flex-col">
        <div className="flex items-center justify-between gap-4 border-b border-line py-2 pr-2 pl-5">
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="grid size-11 place-items-center rounded-control hover:bg-canvas"
          >
            <X aria-hidden className="size-5" />
            <span className="sr-only">Close</span>
          </button>
        </div>
        <div className="flex-1 p-5">{children}</div>
      </div>
    </dialog>
  );
}
