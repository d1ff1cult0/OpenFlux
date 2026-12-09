"use client";

import { useMemo, useState, type ReactNode } from "react";

export interface Column<T> {
  key: string;
  label: string;
  value: (row: T) => number | string | null;
  format?: (v: number | string | null, row: T) => ReactNode;
  align?: "r";
  className?: (row: T) => string | undefined;
  title?: string;
}

/** Sortable, filterable table. Click a header to sort; type to filter. */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  filterPlaceholder,
  initialSort,
  onRowClick,
  selectedKey,
  maxHeight,
  caption,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (r: T) => string;
  filterPlaceholder?: string;
  initialSort?: { key: string; dir: "asc" | "desc" };
  onRowClick?: (r: T) => void;
  selectedKey?: string | null;
  maxHeight?: number;
  caption?: string;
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
          if (va === null) return 1;
          if (vb === null) return -1;
          const cmp = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb));
          return sort.dir === "asc" ? cmp : -cmp;
        });
      }
    }
    return out;
  }, [rows, columns, sort, filter]);

  return (
    <div>
      {filterPlaceholder && (
        <div style={{ padding: "2px 0 8px", display: "flex", gap: 8, alignItems: "center" }}>
          <input
            type="search"
            placeholder={filterPlaceholder}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label={filterPlaceholder}
            style={{ width: 220 }}
          />
          <span style={{ color: "var(--text-3)", fontSize: "var(--fs-xs)" }}>
            {shown.length} of {rows.length} rows
          </span>
        </div>
      )}
      <div className="table-wrap" style={maxHeight ? { maxHeight } : undefined}>
        <table className="data">
          {caption && <caption className="skip-link">{caption}</caption>}
          <thead>
            <tr>
              {columns.map((c) => {
                const dir = sort?.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : "none";
                return (
                  <th
                    key={c.key}
                    className={c.align}
                    aria-sort={dir}
                    title={c.title}
                    tabIndex={0}
                    onClick={() =>
                      setSort((s) => ({ key: c.key, dir: s?.key === c.key && s.dir === "desc" ? "asc" : "desc" }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter")
                        setSort((s) => ({ key: c.key, dir: s?.key === c.key && s.dir === "desc" ? "asc" : "desc" }));
                    }}
                  >
                    {c.label}
                    {sort?.key === c.key ? (sort.dir === "asc" ? " ▲" : " ▼") : ""}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const k = rowKey(r);
              return (
                <tr
                  key={k}
                  aria-selected={selectedKey === k}
                  onClick={onRowClick ? () => onRowClick(r) : undefined}
                  style={onRowClick ? { cursor: "pointer" } : undefined}
                >
                  {columns.map((c) => {
                    const v = c.value(r);
                    return (
                      <td key={c.key} className={[c.align, c.className?.(r)].filter(Boolean).join(" ") || undefined}>
                        {c.format ? c.format(v, r) : v === null ? "–" : String(v)}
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

export function fmt(v: number | string | null | undefined, digits = 1): string {
  if (v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v))) return "–";
  if (typeof v === "string") return v;
  return v.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
