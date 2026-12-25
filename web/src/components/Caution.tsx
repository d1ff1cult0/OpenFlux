import type { ReactNode } from "react";

/** Something to know about a network in one line, with a way out next to it; the explanation opens on request. */
export function Caution({ title, action, open, plain, children }: { title: ReactNode; action?: ReactNode; open?: boolean; plain?: boolean; children: ReactNode }) {
  return (
    <div className={plain ? "caution plain" : "caution"}>
      <details open={open}>
        <summary>{title}</summary>
        <p>{children}</p>
      </details>
      {action}
    </div>
  );
}
