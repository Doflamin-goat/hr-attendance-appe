import type { ReactNode } from "react";
import { EmptyState } from "./EmptyState";

export type Column<T> = {
  key: string;
  header: ReactNode;
  className?: string;
  headerClassName?: string;
  align?: "left" | "right" | "center";
  render: (row: T, index: number) => ReactNode;
};

type Props<T> = {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T, index: number) => string;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyIcon?: ReactNode;
  className?: string;
  dense?: boolean;
  stickyHeader?: boolean;
  maxHeight?: string;
  rowEntrance?: boolean;
};

const alignClass = {
  left: "text-left",
  right: "text-right",
  center: "text-center",
};

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  emptyTitle = "No records found",
  emptyDescription,
  emptyIcon,
  className = "",
  dense = false,
  stickyHeader = false,
  maxHeight,
  rowEntrance = false,
}: Props<T>) {
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={emptyIcon}
        title={emptyTitle}
        description={emptyDescription}
        bordered={false}
        className="py-16"
      />
    );
  }

  const cellPad = dense ? "px-2.5 py-2" : "px-5 py-3.5";
  const scrollStyle = maxHeight ? { maxHeight } : undefined;

  return (
    <div
      className={`min-w-0 overflow-x-auto md:overflow-x-visible ${stickyHeader ? "overflow-y-auto" : ""} ${className}`}
      style={scrollStyle}
    >
      <table className="w-full table-fixed text-sm border-collapse">
        <thead
          className={`bg-transparent border-b border-dashed border-slate-200 ${
            stickyHeader ? "sticky top-0 z-10" : ""
          }`}
        >
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                className={`${cellPad} text-xs font-semibold uppercase tracking-wide text-slate-500 ${
                  alignClass[c.align ?? "left"]
                } ${c.headerClassName ?? ""}`}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
      <tbody>
          {rows.map((row, idx) => (
            <tr
              key={rowKey(row, idx)}
              className={`hover:bg-brand-50/30 transition-colors ${rowEntrance ? "employee-row-enter" : ""}`}
              style={rowEntrance ? { animationDelay: `${600 + Math.min(idx * 120, 600)}ms` } : undefined}
            >
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={`${cellPad} text-slate-700 ${
                    alignClass[c.align ?? "left"]
                  } break-words ${c.className ?? ""}`}
                >
                  {c.render(row, idx)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
