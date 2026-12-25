"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Asks the server for the page again every so many minutes, without a reload: for a screen that stays on. */
export function Renew({ minutes }: { minutes: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), minutes * 60_000);
    return () => clearInterval(timer);
  }, [router, minutes]);
  return null;
}
