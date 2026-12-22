# Running a public OpenFlux instance

For whoever puts OpenFlux on the internet: one machine, Docker Compose, and
Caddy as reverse proxy with automatic TLS. For local use, `docker compose up
--build` as described in the main README is enough.

You are the operator of what you deploy, not the OpenFlux project. The notes on
law and licences below say what the software provides; they are not legal
advice.

## 1. Prepare

- A Linux machine with Docker and the Compose plugin, version 2.24 or later.
  The idle web container uses about 200 MB of memory. Building the images
  compiles Rust and Next.js, which a very small machine may not manage.
- A domain name whose A (and AAAA) record points to the machine.
- Ports 80 and 443 open. Nothing else needs to be reachable.

## 2. Configure

```sh
git clone https://github.com/d1ff1cult0/OpenFlux.git && cd OpenFlux
cp .env.example .env && chmod 600 .env
```

`.env` is read when the containers start and never enters an image. Set:

| Variable | For a public instance |
|---|---|
| `OPENFLUX_DOMAIN` | Your domain, for example `grid.example.org` |
| `OPENFLUX_SITE_URL` | The address with `https://`, for link previews and the sitemap. Set it before building the image |
| `OPENFLUX_OPERATOR_NAME`, `_ADDRESS`, `_EMAIL` | Required: who runs the site. Shown on `/legal` and `/privacy`, which display a warning while they are missing |
| `OPENFLUX_OPERATOR_EXTRA` | Further details your law asks for, such as a company or VAT number |
| `OPENFLUX_DATA_MODE` | `public`, or leave it out |
| `ENTSOE_SECURITY_TOKEN` | Optional |
| `OPEN_METEO_BASE_URL`, `OPEN_METEO_API_KEY` | Required for commercial use; see section 4 |

The other variables are explained in `.env.example`.

## 3. Start

```sh
docker compose -f compose.yaml -f deploy/compose.public.yaml up -d --build
```

`compose.public.yaml` adds Caddy, stops publishing the web app itself, and
limits memory, CPU and log size. Raise the memory limit of the engine if you
want to solve very large networks. To avoid repeating the two files, set
`COMPOSE_FILE=compose.yaml:deploy/compose.public.yaml` in `.env`.

Check:

```sh
docker compose ps                                    # web is "healthy"
curl -sI https://grid.example.org/ | head -1         # 200, valid certificate
curl -s "https://grid.example.org/api/data/prices?source=entsoe&zones=BE"   # "withheld": true
```

Then open `/legal` and `/privacy` and read what they say about you.

### Another reverse proxy

nginx, Traefik or a tunnel work as well. Three things matter:

- **The web app is reachable only through the proxy.** On the same machine, set
  `OPENFLUX_PORT=127.0.0.1:3000` in `.env`; without it Docker publishes the port
  on every interface, usually past the firewall rules of the host.
- **The proxy sets the client address.** The API limits calls per address, taken
  from `CF-Connecting-IP`, then `X-Real-IP`, then the last entry of
  `X-Forwarded-For`. The proxy must overwrite `X-Real-IP` and remove
  `CF-Connecting-IP`, or visitors escape the limit by sending those headers. In
  nginx:

  ```nginx
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header CF-Connecting-IP "";
  ```

  Behind Cloudflare, keep `CF-Connecting-IP` and accept connections from
  Cloudflare only.
- **HTTPS with HSTS.** OpenFlux sends its other security headers, including the
  content security policy, by itself.

## 4. Data licences

- **Data mode.** In `public` mode the server withholds data that is not openly
  licensed before it leaves the server. `private` also serves restricted data;
  it is for one licensee's internal use and never for a public site, also not
  behind a shared password. An ENTSO-E token does not change this: most of that
  data stays withheld.
- **Open-Meteo.** The free service is for non-commercial use. If your instance is
  commercial, take out a subscription and set `OPEN_METEO_BASE_URL` to its
  forecast endpoint and `OPEN_METEO_API_KEY` to its key. Check their terms for
  what counts as commercial. There is no switch yet to turn weather data off; the
  Forecasting lab and `/api/v1/weather` use it.
- **Attribution.** Every figure and API answer names its source and licence. Keep
  that visible if you change the interface. `/trust/sources` lists all sources.

## 5. Logs and personal data

What the software does, as `/privacy` tells your visitors:

- The web app and the engine write no IP addresses to their logs, only startup
  lines, ingestion results and error messages.
- For its rate limit the API keeps a salted hash of each address in memory for at
  most ten minutes after the last request.
- There are no cookies, accounts or analytics.

What the proxy does is up to you. The supplied `Caddyfile` keeps no access log,
and shortens addresses in error messages (IPv4 to /16, IPv6 to /32). Container
logs are limited to three files of 10 MB each, so they are kept by size, not by
age.

If you need access logs, for example against abuse: an IP address is personal
data under the GDPR. Shorten the addresses where you can, delete logs after a
fixed and short period, and state purpose and period on the privacy page
(`web/src/app/privacy/page.tsx`), which now only says that the operator sets
them. Remember what your hosting provider or CDN records.

## 6. Cache and backup

The volume `web-cache` (`/data`) holds one SQLite file with the answers of the
data providers: up to 24 months of history (`OPENFLUX_BACKFILL_MONTHS`), stored
permanently, plus recent data. It contains no visitor data.

A lost cache is downloaded again, slowly, because the providers limit the rate; a
provider may also have corrected or removed old values. A copy while the site
runs (do not copy the file itself, recent writes are in a second file):

```sh
docker compose exec web node -e "new (require('node:sqlite').DatabaseSync)('/data/responses.sqlite').exec(\"VACUUM INTO '/data/backup.sqlite'\")"
docker compose cp web:/data/backup.sqlite "./openflux-cache-$(date +%F).sqlite"
docker compose exec web rm /data/backup.sqlite
```

To restore, with your own file name:

```sh
docker compose stop web
docker compose run --rm --no-deps -v "$PWD/openflux-cache-2026-12-22.sqlite:/restore.sqlite:ro" web \
  sh -c "rm -f /data/responses.sqlite-wal /data/responses.sqlite-shm && cp /restore.sqlite /data/responses.sqlite"
docker compose start web
```

Back up `.env` as well, somewhere private. Caddy's certificates (`caddy-data`) are
requested again if they are lost. `docker compose down -v` deletes all volumes.

## 7. Update

```sh
git pull
docker compose -f compose.yaml -f deploy/compose.public.yaml up -d --build
docker image prune      # removes the replaced images
```

Read `CHANGELOG.md` first: it lists numerical changes. Rebuild now and then also
without a new version, with `--pull`, to get security updates of the base images.
Security problems in OpenFlux: see `SECURITY.md`.
