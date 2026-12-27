"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { guess, prepare, type Entry } from "@/search/match";

/** For an address with nothing on it: the pages whose names are closest to it. */
export function NearestPages() {
  const path = usePathname();
  const [found, setFound] = useState<Entry[]>([]);
  useEffect(() => {
    let gone = false;
    fetch("/search.json")
      .then((r) => (r.ok ? r.json() : []))
      .then((entries: Entry[]) => {
        if (!gone) setFound(guess(prepare(entries), path));
      })
      // Without it the page still has its links.
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [path]);
  return (
    <div role="status">
      {found.length > 0 && (
        <>
          <h2>Were you looking for this?</h2>
          <ul>
            {found.map((x) => (
              <li key={x.href}>
                <Link href={x.href}>{x.title}</Link>
                {x.text && `: ${x.text}`}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
