"use client";

import { useMemo, useState, type ReactNode } from "react";
import { download } from "@/engine/client";
import { Announce } from "./Announce";
import { tableCsv, type ChartTable } from "./chartTable";

export { fmt } from "./format";

export interface Column<T> {
  key: string;
  label: string;
  value: (row: T) => number | string | null;
  format?: (v: number | string | null, row: T) => ReactNode;
  align?: "r";
  className?: (row: T) => string | undefined;
  title?: string;
}

/**
 * Sortable, filterable table. Click a header to sort; type to filter.
 *
 * Keyboard: every header is a button (Enter or Space sorts). With
 * `onRowClick`, the first cell of each row holds a button that selects the
 * row, so rows can be selected without a pointer; `rowLabel` gives that
 * button a fuller accessible name (it must contain the cell's visible text) and
 * `rowButton` is the column that holds it when that is not the first.
 */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  filterPlaceholder,
  initialSort,
  onRowClick,
  rowLabel,
  rowButton = columns[0]?.key,
  selectedKey,
  maxHeight,
  maxRows = Infinity,
  caption,
  csv,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (r: T) => string;
  filterPlaceholder?: string;
  initialSort?: { key: string; dir: "asc" | "desc" };
  onRowClick?: (r: T) => void;
  rowLabel?: (r: T) => string;
  rowButton?: string;
  selectedKey?: string | null;
  maxHeight?: number;
  /** Draw at most this many rows after sorting and filtering; the count says so. */
  maxRows?: number;
  caption?: string;
  /**
   * Offers the table as a CSV file: `table` if given, or else the rows that pass the filter,
   * in their order, with unrounded values. Shown next to the filter.
   */
  csv?: { file: string; table?: () => ChartTable };
}) {
  const [sort, setSort] = useState(initialSort ?? null);
  const [filter, setFilter] = useState("");
  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    let out = f
      ? rows.filter((r) => columns.some((c) => String(c.value(r) ?? "").toLowerCase().includes(f)))
      : rows;
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      if (col) {
        out = [...out].sort((a, b) => {
          const va = col.value(a);
          const vb = col.value(b);
          if (va == null) return 1;
          if (vb == null) return -1;
          const cmp = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb));
          return sort.dir === "asc" ? cmp : -cmp;
        });
      }
    }
    return out;
  }, [rows, columns, sort, filter]);

  const save = () => {
    if (!csv) return;
    const table = csv.table?.() ?? { columns: columns.map((c) => c.label), rows: shown.map((r) => columns.map((c) => c.value(r))) };
    download(csv.file, tableCsv(table), "text/csv");
  };

  return (
    <div>
      {filterPlaceholder && (
        <div style={{ padding: "2px 0 8px", display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <input
            type="search"
            placeholder={filterPlaceholder}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label={filterPlaceholder}
            style={{ flex: "1 1 130px", minWidth: 0, maxWidth: 220 }}
          />
          <span style={{ color: "var(--text-3)", fontSize: "var(--fs-xs)" }}>
            {shown.length} of {rows.length} rows{shown.length > maxRows ? `, first ${maxRows} listed` : ""}
          </span>
          <Announce>{filter ? `${shown.length} of ${rows.length} rows` : ""}</Announce>
          {csv && (
            <button type="button" onClick={save} style={{ marginLeft: "auto" }} title={csv.table ? "Download all rows and all columns" : "Download these rows"}>
              CSV
            </button>
          )}
        </div>
      )}
      <div className="table-wrap" style={maxHeight ? { maxHeight } : undefined}>
        <table className="data">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead>
            <tr>
              {columns.map((c) => {
                const dir = sort?.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : "none";
                return (
                  <th key={c.key} className={c.align} aria-sort={dir} title={c.title}>
                    <button
                      type="button"
                      className="th-sort"
                      onClick={() =>
                        setSort((s) => ({ key: c.key, dir: s?.key === c.key && s.dir === "desc" ? "asc" : "desc" }))
                      }
                    >
                      {c.label}
                      <span aria-hidden="true">{sort?.key === c.key ? (sort.dir === "asc" ? " ▲" : " ▼") : ""}</span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, maxRows).map((r) => {
              const k = rowKey(r);
              const selected = selectedKey === k;
              return (
                <tr
                  key={k}
                  data-selected={selected || undefined}
                  onClick={onRowClick ? () => onRowClick(r) : undefined}
                  style={onRowClick ? { cursor: "pointer" } : undefined}
                >
                  {columns.map((c) => {
                    const v = c.value(r);
                    const content = c.format ? c.format(v, r) : v === null ? "–" : String(v);
                    return (
                      <td key={c.key} className={[c.align, c.className?.(r)].filter(Boolean).join(" ") || undefined}>
                        {onRowClick && c.key === rowButton ? (
                          // The row's click handler receives the bubbled click (mouse, Enter or Space).
                          <button type="button" className="row-select" aria-label={rowLabel?.(r)} aria-current={selected || undefined}>
                            {content}
                          </button>
                        ) : (
                          content
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
