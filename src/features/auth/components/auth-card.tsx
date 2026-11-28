import type { ReactNode } from "react";

export function AuthCard({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="rounded-surface border border-line bg-surface p-5 sm:p-8">
      <h1 className="text-2xl font-semibold">{title}</h1>
      {description ? <p className="mt-1.5 text-ink-muted">{description}</p> : null}
      <div className="mt-6">{children}</div>
      {footer ? <div className="mt-6 border-t border-line pt-4 text-sm">{footer}</div> : null}
    </div>
  );
}

export const textLinkStyles = "font-semibold text-brand underline underline-offset-4";
