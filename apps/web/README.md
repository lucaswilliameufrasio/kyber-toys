# Kyber Toys web app

SvelteKit app (Node adapter) with typed Server-Sent Events for five toy datasets
and five working pages: **Radar**, **Pregão**, **Fronteiras**, **Formigueiro** and
**SQL Arcade**. Kyber live queries run on the server with `kybersql@0.1.1`.

## Pages

| Route | Composition |
| --- | --- |
| `/` | Index linking the five pages |
| `/radar` | Agent-lane timeline with file blocks, conflict list, selected-file readout, a **Mover Lin** action and SQL panel |
| `/pregao` | Trading terminal: 1/5/15-minute candles, order-book ladder, limit-order ticket, trade tape, depth and volume panels |
| `/fronteiras` | Live stage map with terrain tiles, RLS-filtered role view, legal neutral neighbors, fixed inspector, ranking and viewport switch |
| `/formigueiro` | Live stage settlement with resident nodes, trade routes, derived totals, separate event feed, tick controls and replay check |
| `/sql-arcade` | Workbench editor above a live tabular result, with change highlighting, explained refusals and session controls |

The pages are built with small custom Svelte components over the graphite tokens in
`src/app.css`; there is no UI kit or external font. `src/lib/live.svelte.ts` wraps
`EventSource` for the browser: it replaces state with each full snapshot/change,
reports connection status, retries after an interruption, and can switch endpoint
query parameters when Fronteiras changes role or viewport. Pregão reloads its
accounts, trades and candles from `GET /api/pregao/orders` after live book changes
and after an order submission. Formigueiro reloads its append-only feed from
`GET /api/formigueiro/feed` after live changes and tick submissions. SQL Arcade
uses its own EventSource with `streamId`, keeps the editor text on refusal,
highlights new or changed rows between deliveries, and deletes its disposable
session on navigation/pagehide when the browser permits. The chosen compositions
and the truthful limits of the fixture data are recorded in
[visual directions](../../docs/visual-directions.md). See also the
[reproducible five-toy tour](../../docs/tour.md).

## Endpoints

Each toy has its own schema and one `GET` route returning an SSE stream:

| Toy | Route | Schema / tables | Sample query |
| --- | --- | --- | --- |
| Radar | `/api/radar` | `toys_radar.claims` | Claims and conflicts grouped by file path |
| Pregão | `/api/pregao` | `toys_pregao.orders` | Open orders grouped by side and price |
| Fronteiras | `/api/fronteiras` | `toys_fronteiras.tiles` | Tiles in a viewport, filtered by role RLS |
| Formigueiro | `/api/formigueiro` | `toys_formigueiro.world`, `residents`, `trades`, `events` | Residents with tick, seed, food, coins and trade aggregates |
| SQL Arcade (legacy stream) | `/api/sql-arcade` | `toys_sql_arcade.scores` | Leaderboard totals, runs and best level |

Pregão also stores `toys_pregao.accounts`, `trades` and `candles`. `candles` holds
60 seeded one-minute bars for a simulated session; each fill updates the latest
bar's high, low, close and volume. They are fixture data, not real market prices.
`GET /api/pregao/orders` returns accounts, open orders, trades and candles.

Fronteiras seeds a 7 × 5 terrain map and accepts optional integer query parameters
`xMin`, `yMin`, `xMax`, `yMax` (defaults `0,0,2,2`; maximum span 21x21) plus
`role=north|south|east` (default `north`). Invalid viewport or role values return
`400` JSON. The live query runs through `sql.as({ role: 'frontier_<role>' })` as
a NOLOGIN role with `SELECT` authorization; RLS policies show only tiles owned by
that role or orthogonally adjacent to its territory. Hidden tiles produce neither
snapshot rows nor incremental results, and the roles have no direct table write
permission. `GET /api/fronteiras/ranking` returns global tile counts per owner,
and `POST /api/fronteiras/expand` with `{"role":"north","x":2,"y":1}` atomically
claims a neutral, non-water tile adjacent to that role. The conditional `UPDATE`
allows only one winner in a simultaneous race and returns a generic `409` for
unavailable, water, non-adjacent or hidden coordinates.

Formigueiro runs a deterministic seeded colony (`src/lib/server/colony.ts`): seed
`7` starts at tick `12` with three residents holding integer `food` and `coins`.
Each tick picks work and a trade from the seed, tick and current balances without
using wall time; every job and trade appends a row to `toys_formigueiro.events`,
while resident balances and trades form the derived state. `POST /api/formigueiro/step`
accepts `{"ticks":1}` through `10` (default `1`) under an advisory transaction lock.
`GET /api/formigueiro/feed?after=0` returns the newest event rows (joins resolve
resident and buyer names); `POST /api/formigueiro/replay` replays the world seed
from the initial fixture to the current tick and compares each final resident
balance with the database. Replay supports 0–1000 ticks since the seed.

SQL Arcade sessions are disposable sandboxes (`src/lib/server/arcade.ts`), separate
from the legacy `toys_sql_arcade.scores` stream:

- `POST /api/sql-arcade/sessions` creates a random schema `arcade_<id>` and a NOLOGIN
  role `sql_arcade_<id>`, seeds `players(1..3)` and `scores`, and grants only
  `USAGE` plus `SELECT`. The role gets `search_path` on its schema and per-role
  limits (`statement_timeout = 500ms`, `lock_timeout = 200ms`,
  `kyber.rerun_timeout = 500ms`). It returns `sessionId`, `expiresAt`, `limits` and
  `tables`. At most 24 sessions are active; each expires after 20 minutes of
  inactivity and a periodic sweep drops expired schemas and roles. The demo
  PostgreSQL superuser is required for session roles and DDL.
- `POST /api/sql-arcade/sessions/<id>/queries` with `{"sql":"select ..."}` accepts
  one read-only SELECT/WITH/TABLE/VALUES statement up to 2000 chars, strips a
  trailing semicolon, and wraps it as
  `select * from (<sql>) as sandbox_result limit 201` for the live watch. Success
  returns `{streamId, columns, rows, rowCount, limits}`. A new query replaces the
  session's previous stream. Invalid/unsupported input returns `400`, an initial
  timeout `408`, a result above 200 rows `413` with `RESULT_TOO_LARGE`, and live
  refusals such as `now()`/`random()` `422` with `KYBER_REFUSED`. Errors are
  `{error, code, explanation}`; explanations also cover syntax errors, missing
  tables/columns, permission denied and timeout.
- `GET /api/sql-arcade/streams/<streamId>` is the SSE stream: `snapshot` then
  `change` payloads contain `{type, toy:"sql-arcade", data, columns, rowCount,
  txids, resynced}`. A live failure or rerun above the row limit emits
  `{type:"error", toy:"sql-arcade", code, error, explanation}` and closes. The first
  connection must arrive within 10 seconds; disconnect or abort closes the live
  handle, removes the stream and releases its Kyber subscription. If a rerun
  produces more than 200 rows, the stream emits `RESULT_TOO_LARGE` and closes.
- `POST /api/sql-arcade/sessions/<id>/simulate` inserts one deterministic next game
  into that session's `scores` under an advisory transaction lock and returns
  `201 {game}` so open SELECTs update live.
- `DELETE /api/sql-arcade/sessions/<id>` is idempotent; it closes active streams,
  drops the sandbox schema cascade and drops the role. The workbench calls it on
  **Nova sessão**, client navigation and `pagehide` (JSON content-type avoids
  SvelteKit's CSRF form guard). The periodic sweep is the fallback if the browser
  disappears.

A separate `GET /api/health` route checks `SELECT kyber.version()` and returns
`{"status":"ready"}` or `503 {"status":"unavailable"}` for Compose readiness checks.

The streams read only their own schemas. If upgrading the previous sample datasets,
recreate **only disposable** Radar, Pregão, Fronteiras and Formigueiro fixtures with
`docker compose exec web node src/cli.ts seed radar,pregao,fronteiras,formigueiro`.
This discards previous sample rows in those schemas. The local simulators also expose:

- `POST /api/radar/step` with JSON `{}` moves Lin between two files, increments token
  and cost counters, and resolves or recreates the conflict with Ada.
- `GET /api/pregao/orders` returns the three accounts, outstanding orders, trades and candles.
  `POST /api/pregao/orders` with `{"trader":"ada","side":"buy","price":101,"quantity":2}`
  submits a fictional limit order in cents. Crossing orders execute at the resting
  price, in price/time order, skipping self-trades, and update the latest candle bar.
  An insufficient balance returns 422.
- Fronteiras' `GET /api/fronteiras/ranking`, `POST /api/fronteiras/expand` and role-aware
  `GET /api/fronteiras?role=north&xMin=0&yMin=0&xMax=6&yMax=4` are described above.
- Formigueiro's `POST /api/formigueiro/step`, `GET /api/formigueiro/feed` and
  `POST /api/formigueiro/replay` are described above. A missing seed fixture returns
  `409` on step/replay; invalid step counts or feed cursors return `400`.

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
data: {"type":"snapshot","toy":"radar","data":[{"path":"src/server.ts","claims":2,"conflicts":1,"agents":["Ada","Lin"],"tokens":13240,"cost_cents":70}, ...]}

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
mise exec -- npm run dev                 # http://localhost:5173/ (five pages)
mise exec -- npm run check               # svelte-kit sync + svelte-check
mise exec -- npm run build               # outputs apps/web/build (Node adapter)
PORT=3000 HOST=127.0.0.1 mise exec -- node apps/web/build
mise exec -- npm run typecheck           # probe typecheck
```

Integration tests create temporary databases on a disposable PostgreSQL 19 +
Kyber instance at port `55485`: `mise exec -- node tests/market.mjs`,
`tests/fronteiras.mjs`, `tests/formigueiro.mjs`, `tests/arcade.mjs` and
`tests/cli.mjs`. They cover order matching/rollback, RLS visibility and race
expansion, deterministic ticks/replay, SQL Arcade sandbox roles/SELECT/refusals/
row and time limits/tenant separation/subscription cleanup, and CLI init
idempotence plus reset isolation. The stream smoke test against the Compose lab is
`mise exec -- node tests/streams.mjs`. The reproducible tour is documented in
[docs/tour.md](../../docs/tour.md).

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
