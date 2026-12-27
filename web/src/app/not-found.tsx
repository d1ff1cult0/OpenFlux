import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { NearestPages } from "@/components/NearestPages";
import { PageHead } from "@/components/Shell";
import { PILLARS, REPO_URL } from "@/site";

export const metadata: Metadata = { title: "Page not found" };

export default async function NotFound() {
  // The navigation depends on the address, which a page built once does not know.
  await connection();
  return (
    <>
      <PageHead title="Page not found" lead="There is nothing at this address. It may have moved, or have a typing error in it." />
      <div className="content prose not-found">
        <NearestPages />
        <h2>Or start here</h2>
        <ul>
          {PILLARS.map((p) => (
            <li key={p.id}>
              <Link href={p.href}>{p.label}</Link>: {p.tagline}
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
