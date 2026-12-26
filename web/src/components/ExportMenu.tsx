"use client";

import { useEffect, useRef } from "react";

export interface ExportItem {
  label: string;
  detail: string;
  run: () => void;
  disabled?: boolean;
}

/** A button that opens a short list of downloads. Escape, a choice or a click elsewhere closes it. */
export function ExportMenu({ items }: { items: ExportItem[] }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      const menu = ref.current;
      if (!menu?.open) return;
      if (e instanceof KeyboardEvent) {
        if (e.key !== "Escape") return;
        menu.open = false;
        menu.querySelector("summary")?.focus();
      } else if (!menu.contains(e.target as Node)) menu.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("focusin", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("focusin", close);
      document.removeEventListener("keydown", close);
    };
  }, []);
  return (
    <details className="export-menu" ref={ref}>
      <summary className="btn">Export</summary>
      <div className="export-list">
        {items.map((i) => (
          <button
            key={i.label}
            type="button"
            disabled={i.disabled}
            onClick={() => {
              if (ref.current) {
                ref.current.open = false;
                ref.current.querySelector("summary")?.focus();
              }
              i.run();
            }}
          >
            <b>{i.label}</b>
            <span>{i.detail}</span>
          </button>
        ))}
      </div>
    </details>
  );
}
