import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { PageHead } from "@/components/Shell";
import { PILLARS, REPO_URL } from "@/site";

export const metadata: Metadata = { title: "Page not found" };

export default async function NotFound() {
  // The navigation depends on the address, which a page built once does not know.
  await connection();
  return (
    <>
      <PageHead title="Page not found" lead="There is nothing at this address. Perhaps it is one of these:" />
      <div className="page prose">
        <ul>
          {PILLARS.flatMap((p) => p.items)
            .filter((x) => !x.planned)
            .map((x) => (
              <li key={x.href}>
                <Link href={x.href}>{x.label}</Link>: {x.summary}
              </li>
            ))}
        </ul>
        <p>
          Did a link bring you here? <a href={`${REPO_URL}/issues`}>Report it</a>, and it will be repaired.
        </p>
      </div>
    </>
  );
}
