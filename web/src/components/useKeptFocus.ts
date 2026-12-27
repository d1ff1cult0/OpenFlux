"use client";

import { useEffect, useRef, type SyntheticEvent } from "react";

/**
 * For a view with buttons that disappear, or can no longer be used, when they are pressed. Without this
 * the focus then goes to the start of the page; with it, to the nearest part that is still there.
 * Give the handlers to the element around the view.
 */
export function useKeptFocus() {
  /** What had the focus last, and everything around it. */
  const path = useRef<Element[]>([]);
  useEffect(() => {
    const [last, ...around] = path.current;
    const at = document.activeElement;
    // A button that has just been disabled still has the focus at this moment, and loses it right after.
    if (!last || (last.isConnected && !last.matches(":disabled")) || (at && at !== document.body && at !== last)) return;
    const next = around.find((e): e is HTMLElement => e instanceof HTMLElement && e.isConnected);
    if (!next) return;
    if (next.tabIndex < 0) next.tabIndex = -1;
    next.focus({ preventScroll: true });
  });
  const note = (e: SyntheticEvent) => {
    const all: Element[] = [];
    for (let at: Element | null = e.target as Element; at; at = at === e.currentTarget ? null : at.parentElement) all.push(at);
    path.current = all;
  };
  return {
    onFocus: note,
    // The focus can be there from before the page had its script, so that nobody saw it arrive.
    onKeyDown: note,
    onPointerDown: () => {
      path.current = [];
    },
  };
}
