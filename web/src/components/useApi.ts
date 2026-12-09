"use client";

import { useEffect, useState } from "react";

export interface ApiState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
}

/**
 * Fetches JSON from an API route and re-fetches when `url` changes (null =
 * idle). While a new URL loads, the previous data stays visible.
 */
export function useApi<T>(url: string | null): ApiState<T> {
  const [res, setRes] = useState<{ url: string | null; data: T | null; error: string | null }>({ url: null, data: null, error: null });
  useEffect(() => {
    if (url === null) return;
    const ctrl = new AbortController();
    fetch(url, { signal: ctrl.signal })
      .then(async (r) => {
        const body = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
        if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
        setRes({ url, data: body as T, error: null });
      })
      .catch((e: Error) => {
        if (e.name !== "AbortError") setRes({ url, data: null, error: e.message });
      });
    return () => ctrl.abort();
  }, [url]);
  return { data: res.data, error: res.url === url ? res.error : null, loading: url !== null && res.url !== url };
}
