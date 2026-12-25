"use client";

import { useEffect } from "react";

/** Keeps the settings of a view in the address, so that the address in the bar is a link to what is on the screen. Empty values are left out. */
export function useQueryInAddress(params: Record<string, string | null>) {
  const q = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1])).toString().replaceAll("%2C", ",");
  useEffect(() => {
    const next = window.location.pathname + (q ? `?${q}` : "");
    if (next !== window.location.pathname + window.location.search) window.history.replaceState(null, "", next);
  }, [q]);
}
