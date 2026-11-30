import { cn } from "@/lib/cn";

import type { ReactNode } from "react";

export type Column<Row> = {
  header: string;
  cell: (row: Row) => ReactNode;
  align?: "left" | "right";
  /** For references, dates and amounts that read badly when broken. */
  nowrap?: boolean;
};

type DataTableProps<Row> = {
  /** Describes the table to screen readers. */
  caption: string;
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string | number;
  empty: ReactNode;
};

/** A table on wide screens; one labelled block per row on phones. */
export function DataTable<Row>({ caption, columns, rows, rowKey, empty }: DataTableProps<Row>) {
  if (rows.length === 0) return <>{empty}</>;

  return (
    <>
      {/* "relative" keeps screen-reader-only text inside the scrolling area. */}
      <div className="relative hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-line bg-subtle">
              {columns.map((column) => (
                <th
                  key={column.header}
                  scope="col"
                  className={cn(
                    "px-4 py-3 font-semibold text-ink-muted first:pl-6 last:pr-6",
                    column.align === "right" ? "text-right" : "text-left",
                  )}
                >
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={rowKey(row)} className="border-b border-line last:border-0">
                {columns.map((column) => (
                  <td
                    key={column.header}
                    className={cn(
                      "px-4 py-3 align-top tabular-nums first:pl-6 last:pr-6",
                      column.align === "right" && "text-right",
                      column.nowrap && "whitespace-nowrap",
                    )}
                  >
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="divide-y divide-line md:hidden" aria-label={caption}>
        {rows.map((row) => (
          <li key={rowKey(row)} className="px-4 py-4">
            <dl className="space-y-1.5 text-sm">
              {columns.map((column) => (
                <div key={column.header} className="flex items-start justify-between gap-4">
                  <dt className="shrink-0 text-ink-muted">{column.header}</dt>
                  <dd className="min-w-0 text-right break-words tabular-nums">
                    {column.cell(row)}
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}
