import type { ReactNode } from "react";

export type SummaryItem = { label: string; value: ReactNode; hint?: ReactNode };

/** A few current facts about the account, shown as one ruled strip. */
export function SummaryStrip({ items }: { items: SummaryItem[] }) {
  return (
    <dl className="grid gap-px overflow-hidden rounded-surface border border-line bg-line sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
      {items.map((item) => (
        <div key={item.label} className="bg-surface px-4 py-4 sm:px-5">
          <dt className="text-sm text-ink-muted">{item.label}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums">{item.value}</dd>
          {item.hint ? <dd className="mt-1 text-sm text-ink-muted">{item.hint}</dd> : null}
        </div>
      ))}
    </dl>
  );
}
