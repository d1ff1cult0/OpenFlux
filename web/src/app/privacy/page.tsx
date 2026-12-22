import type { Metadata } from "next";
import { connection } from "next/server";
import { PageHead } from "@/components/Shell";
import { operator } from "@/platform/operator";

export const metadata: Metadata = { title: "Privacy" };

export default async function Page() {
  await connection();
  const op = operator();
  return (
    <>
      <PageHead title="Privacy notice" lead="OpenFlux is built to process as little personal data as possible." />
      <div className="content prose">
        <h2>What this website does not do</h2>
        <ul>
          <li>No cookies, no local storage of identifiers, no analytics, no tracking pixels, no advertising.</li>
          <li>No user accounts.</li>
          <li>No third-party requests from your browser: fonts, map geometry and the simulation engine are served from this website. Energy data is fetched by the server, never with your personal data.</li>
          <li>Networks that you import or build are processed in your browser only and are not uploaded. (If your browser cannot run WebAssembly, the server solves networks from the library of this website instead, with your changes to them, and does not store them.) If you copy a link to a network of your own, the network is in the part of the link after the &ldquo;#&rdquo;, which browsers do not send to this website. Whoever has the link can open it.</li>
        </ul>
        <h2>What is processed</h2>
        <p>
          To deliver pages, the web server necessarily receives your IP address and request details (GDPR art. 6(1)(f), legitimate interest in operating the website).
          OpenFlux itself does not write IP addresses to its logs. A reverse proxy or hosting provider in front of a deployment may keep access logs; their retention is set by the operator.
        </p>
        <p>
          The <a href="/engineer/api">API</a> limits how often one client may call it. For that it keeps a hash of the IP address, salted with a random value that changes
          whenever the server restarts and is never stored, in memory for at most ten minutes after the last request (GDPR art. 6(1)(f), protecting the service and the
          data providers from overload). Networks sent to the power-flow and balancing endpoints are solved in memory and not stored.
        </p>
        <h2>Controller and contact</h2>
        {op.name ? (
          <p>
            The controller is the operator of this deployment: {op.name}
            {op.email && (
              <>
                {" "}
                (<a href={`mailto:${op.email}`}>{op.email}</a>)
              </>
            )}
            . You have the rights of access, rectification, erasure, restriction, objection and to lodge a complaint with a supervisory authority
            (in Belgium: the Gegevensbeschermingsautoriteit / Autorité de protection des données).
          </p>
        ) : (
          <div className="notice warn">No operator is configured for this deployment; see the legal notice.</div>
        )}
      </div>
    </>
  );
}
