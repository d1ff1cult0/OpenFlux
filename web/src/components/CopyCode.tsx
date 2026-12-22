"use client";

import { useState } from "react";

/** Commands or code with a button that copies them. */
export function CopyCode({ children, label }: { children: string; label: string }) {
  const [note, setNote] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(children);
      setNote("Copied");
    } catch {
      // Without HTTPS or permission; the text can still be selected.
      setNote("Copying is blocked; select the text");
    }
    setTimeout(() => setNote(""), 2500);
  };
  return (
    <div className="copy-code">
      <pre className="mono api-pre">{children}</pre>
      <div className="copy-code-bar">
        <span role="status">{note}</span>
        <button onClick={copy} aria-label={`Copy: ${label}`}>
          Copy
        </button>
      </div>
    </div>
  );
}
