"use client";

import { useEffect, useRef, useState } from "react";

/** After the last keystroke or step of a slider, so that not every value on the way is read out. */
const QUIET_MS = 700;

/**
 * Says to a screen reader what a change led to, where the result is somewhere else on the page.
 * What is there when the page opens is not news, and is not said.
 */
export function Announce({ children }: { children: string }) {
  const [said, setSaid] = useState("");
  const opening = useRef(children !== "");
  useEffect(() => {
    const news = !opening.current || document.activeElement !== document.body;
    const t = setTimeout(() => {
      opening.current = false;
      if (news) setSaid(children);
    }, QUIET_MS);
    return () => clearTimeout(t);
  }, [children]);
  return (
    <span className="sr-only" role="status">
      {said}
    </span>
  );
}
