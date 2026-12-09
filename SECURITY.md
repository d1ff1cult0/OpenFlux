# Security policy

## Supported versions

OpenFlux is in the 0.x series. Only the latest 0.x release (and the `main`
branch) receives security fixes.

| Version | Supported |
|---|---|
| latest 0.x | yes |
| older | no |

## Reporting a vulnerability

Please report vulnerabilities **privately** through GitHub Security
Advisories: open the repository's **Security** tab and choose **Report a
vulnerability** (https://github.com/d1ff1cult0/OpenFlux/security/advisories/new).
Do not open a public issue for a suspected vulnerability.

Please include the affected component (engine crate, server, web app), version
or commit, steps to reproduce, and the impact you expect. The maintainer aims
to acknowledge reports within 7 days and to agree on a disclosure timeline
with the reporter. This is a volunteer project; there is no bug bounty.

## Scope

In scope:

- the Rust crates, the `openflux` CLI and `openflux-server`;
- the web application in `web/`, including its API routes, licence
  enforcement (serving restricted data in public mode is treated as a
  security issue) and the engine proxy;
- the Dockerfiles and compose configuration in this repository.

Out of scope: vulnerabilities in third-party services (Energy-Charts,
ENTSO-E, Open-Meteo), in deployments operated by others (report to their
operator), and denial of service by solving very large networks on an
instance without resource limits (operators should set limits; the server
rejects bodies above 32 MiB and the web proxy above 8 MiB).

## Secrets

- Secrets (e.g. `ENTSOE_SECURITY_TOKEN`, `OPEN_METEO_API_KEY`) are read from
  the environment only, from a single `.env` at the repository root that is
  gitignored and excluded from Docker build contexts (`.dockerignore`).
- Tokens are never part of cache keys, provenance records, log lines or API
  responses.
- `.env.example` documents every variable with empty values. If a secret is
  ever committed, revoke it at the provider first, then remove it from history.

## Dependency auditing

- Dependencies are pinned in `Cargo.lock` and `web/package-lock.json`.
- `cargo audit` (RustSec advisory database) and `npm audit --audit-level=high
  --omit=dev` run in CI on every pull request and push to `main`
  (`.github/workflows/ci.yml`). A scheduled run is planned. To run locally:

```sh
cargo install cargo-audit --locked && cargo audit
cd web && npm audit --omit=dev
```
