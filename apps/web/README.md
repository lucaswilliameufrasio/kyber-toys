# Kyber Toys web app

SvelteKit app (Node adapter) with typed Server-Sent Events for five toy datasets
and two working pages: **Radar** and **Pregão**. The other three toys expose API
streams only. Kyber live queries run on the server with `kybersql@0.1.1`.

## Pages

| Route | Composition |
| --- | --- |
| `/` | Index linking the two pages and marking the other APIs |
| `/radar` | Agent-lane timeline with file blocks, conflict list, selected-file readout, a **Mover Lin** action and SQL panel |
| `/pregao` | Trading terminal: 1/5/15-minute candles, order-book ladder, limit-order ticket, trade tape, depth and volume panels |

The pages are built with small custom Svelte components over the graphite tokens in
`src/app.css`; there is no UI kit or external font. `src/lib/live.svelte.ts` wraps
`EventSource` for the browser: it replaces state with each full snapshot/change,
reports connection status, and retries after an interruption. Pregão reloads its
accounts, trades and candles from `GET /api/pregao/orders` after live book changes
and after an order submission. The chosen compositions and the truthful limits of
the fixture data are recorded in [visual directions](../../docs/visual-directions.md).

## Endpoints

Each toy has its own schema and one `GET` route returning an SSE stream:

| Toy | Route | Schema / tables | Sample query |
| --- | --- | --- | --- |
| Radar | `/api/radar` | `toys_radar.claims` | Claims and conflicts grouped by file path |
| Pregão | `/api/pregao` | `toys_pregao.orders` | Open orders grouped by side and price |
| Fronteiras | `/api/fronteiras` | `toys_fronteiras.tiles` | Tiles in a viewport |
| Formigueiro | `/api/formigueiro` | `toys_formigueiro.world`, `residents`, `trades` | Residents with tick, trades and traded quantity |
| SQL Arcade | `/api/sql-arcade` | `toys_sql_arcade.scores` | Leaderboard totals, runs and best level |

Pregão also stores `toys_pregao.accounts`, `trades` and `candles`. `candles` holds
60 seeded one-minute bars for a simulated session; each fill updates the latest
bar's high, low, close and volume. They are fixture data, not real market prices.
`GET /api/pregao/orders` returns accounts, open orders, trades and candles.

`/api/fronteiras` accepts optional integer query parameters `xMin`, `yMin`, `xMax`,
`yMax` (defaults `0,0,2,2`; maximum span 21x21). Invalid values return `400` JSON.

A separate `GET /api/health` route checks `SELECT kyber.version()` and returns
`{"status":"ready"}` or `503 {"status":"unavailable"}` for Compose readiness checks.

The streams read only their own schemas. If upgrading the previous sample datasets,
recreate **only disposable** Radar and Pregão fixtures with
`docker compose exec web node src/cli.ts seed radar,pregao`. This discards previous
sample rows in those schemas. The local simulator also exposes:

- `POST /api/radar/step` with JSON `{}` moves Lin between two files, increments token
  and cost counters, and resolves or recreates the conflict with Ada.
- `GET /api/pregao/orders` returns the three accounts, outstanding orders, trades and candles.
  `POST /api/pregao/orders` with `{"trader":"ada","side":"buy","price":101,"quantity":2}`
  submits a fictional limit order in cents. Crossing orders execute at the resting
  price, in price/time order, skipping self-trades, and update the latest candle bar.
  An insufficient balance returns 422.

A stream request that fails before the first
snapshot returns JSON `{ "type": "error", "toy": "...", "error": "..." }`:

- `400` invalid viewport parameters
- `503` database or live-query failure
- `504` initial snapshot timeout (`KYBER_TOYS_WATCH_TIMEOUT_MS`, default `15000`)
- `499` client disconnected while waiting for the initial snapshot

## SSE contract

Response headers: `content-type: text/event-stream; charset=utf-8`,
`cache-control: no-cache, no-transform`, `connection: keep-alive`,
`x-accel-buffering: no`.

The first event is always `snapshot`; subsequent deliveries are `change`; a live
query failure after opening emits `error` and ends the stream. Each `data:` line is
one JSON object:

```text
event: snapshot
data: {"type":"snapshot","toy":"radar","data":[{"path":"README.md","claims":1,"conflicts":0}, ...]}

event: change
data: {"type":"change","toy":"radar","data":[...],"changes":[{"kind":"added","row":{...},"newIndex":3,"key":"tmp/file.ts","txids":["684"]}],"txids":["684"],"resynced":false}

event: error
data: {"type":"error","toy":"radar","error":"..."}
```

`data` on a `change` is the complete current result. `changes` contains the
kybersql `LiveEvent` items for that delivery (`added`, `changed`, `removed` with
`newIndex`/`oldIndex` and `key`), `txids` are the commits first shown in the
batch, and `resynced` is true when kybersql re-read the result after a reconnect.
The TypeScript payload types live in `src/lib/sse.ts`.

Lifecycle: the request `AbortSignal` is passed to `watch()`, so a client
disconnect cancels the live query. Cancelling the response stream or aborting
the request also closes the batch iterator and the kybersql handle; an initial
timeout aborts the pending watch and closes it. `sql` is created once per
process with `isolateCancels: true`.

## Dataset CLI

Run from the repository root with the database reachable (see `DATABASE_URL`
below). Target one toy per command, several comma-separated or space-separated
names, or `all`:

```sh
mise exec -- npm run seed -- radar
mise exec -- npm run seed -- radar,pregao
mise exec -- npm run seed -- all
mise exec -- npm run reset -- radar
```

- `init <toy>` creates and seeds missing schemas only. Compose runs `init all` on startup.
- `seed <toy>` recreates only that toy's schema and inserts its sample rows.
- `reset <toy>` recreates only that toy's schema and tables with no rows. Other
  toys' schemas and data are untouched.
- Both `seed` and `reset` discard existing data in the selected schemas.

Direct CLI form is `mise exec -- node apps/web/src/cli.ts seed radar` (Node 26
runs the TypeScript directly). Missing or unknown toy names print usage and exit 1.

## Run and validate

`mise.toml` at the repository root pins Node 26.15.0 and npm 12.2.3. The default
database URL matches the local Compose lab (`127.0.0.1:55482`, user `postgres`,
password `local-demo`, database `lab`); set `DATABASE_URL` to override it. No
`.env` file is required.

```sh
mise exec -- npm ci
mise exec -- npm run seed -- all         # optional sample data
mise exec -- npm run dev                 # http://localhost:5173/radar and /pregao
mise exec -- npm run check               # svelte-kit sync + svelte-check
mise exec -- npm run build               # outputs apps/web/build (Node adapter)
PORT=3000 HOST=127.0.0.1 mise exec -- node apps/web/build
mise exec -- npm run typecheck           # probe typecheck
```

From `apps/web` the same scripts are `npm run dev`, `npm run build`,
`npm run check`, `npm run seed -- radar`, `npm run reset -- radar`. The root
`package.json` registers `apps/web` in `workspaces` and delegates these scripts
with `-w web`.

Smoke an SSE endpoint:

```sh
curl -sSN --max-time 2 http://127.0.0.1:3000/api/radar
```

## Compose integration notes

- From the repository root, `docker compose up -d --build --wait` starts both
  services. The host endpoint is `http://127.0.0.1:55483/api/health`.
- Adapter-node reads `HOST` (bind `0.0.0.0` inside the container) and `PORT`
  (default `3000`). Expose/forward that port; do not expose PostgreSQL outside
  the Compose network. Set `ORIGIN` if the app is served behind a reverse proxy
  that needs an absolute origin.
- Set `DATABASE_URL=postgres://postgres:local-demo@db:5432/lab` (service name
  `db`, internal port `5432`) or use the credentials from your own database
  service. Keep the URL in Compose/environment, not in a committed `.env`.
- Make the web service depend on the database healthcheck (the existing lab
  healthcheck runs `SELECT kyber.version()`), and make sure the database has the
  `kyber` extension and PostgreSQL 19 logical decoding available as required by
  the root design notes. For a web readiness check, probe `/api/health`.
- The runtime image runs as `node` without npm. Use
  `docker compose exec web node src/cli.ts seed radar` for the dataset CLI.
- SSE needs unbuffered proxying. The route already sends `x-accel-buffering: no`
  and `cache-control: no-transform`; if a reverse proxy sits in front, disable
  response buffering and use a read timeout longer than an idle stream.
- Environment variables understood by the app: `DATABASE_URL`,
  `KYBER_TOYS_WATCH_TIMEOUT_MS` (initial snapshot timeout), `HOST`, `PORT`,
  `ORIGIN`.

The web workspace uses TypeScript 6.0.3 because SvelteKit 3.5.3 and
svelte-check 4.8.1 require ^6 or ^7.1, excluding the probe's 7.0.2.
