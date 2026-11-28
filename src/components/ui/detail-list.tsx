import type { ReactNode } from "react";

/** Labelled facts about one record. Long text keeps its line breaks. */
export function DetailList({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="divide-y divide-line">
      {items.map((item) => (
        <div key={item.label} className="py-3 first:pt-0 last:pb-0 sm:flex sm:gap-6">
          <dt className="text-sm text-ink-muted sm:w-48 sm:shrink-0">{item.label}</dt>
          <dd className="mt-0.5 min-w-0 break-words whitespace-pre-line sm:mt-0">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
