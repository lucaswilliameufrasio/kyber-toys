# Five-toy tour

Five small toys explore live SQL with [Kyber](https://github.com/reylosql/kyber) and
PostgreSQL 19. Each toy owns an independent schema, fixture, reset/seed CLI target and
page; one SvelteKit server delivers all five. The [short recording](media/tour.mp4)
shows the five pages being exercised locally.

## Run all five together from a clean clone

Requirements: `git`, [mise](https://mise.jdx.dev/) and Docker Compose. Ports `55482`
(PostgreSQL) and `55483` (web) bind only to loopback. `mise.toml` pins Node.js 26.15.0
and npm 12.2.3.

```sh
git clone https://github.com/lucaswilliameufrasio/kyber-toys.git
cd kyber-toys
mise trust
mise install
docker compose up -d --build --wait
mise exec -- npm ci
mise exec -- node tests/streams.mjs
```

Compose builds PostgreSQL 19 with Kyber 0.1.1, starts the web image with
`node src/cli.ts init all`, and waits for both healthchecks. `init all` creates only
missing schemas, so restarting the lab does not overwrite data.

Open [http://127.0.0.1:55483/](http://127.0.0.1:55483/) for the index, or go directly
to [`/radar`](http://127.0.0.1:55483/radar),
[`/pregao`](http://127.0.0.1:55483/pregao),
[`/fronteiras`](http://127.0.0.1:55483/fronteiras),
[`/formigueiro`](http://127.0.0.1:55483/formigueiro) or
[`/sql-arcade`](http://127.0.0.1:55483/sql-arcade).

The disposable lab can be removed with `docker compose down -v`. Never reuse a
PostgreSQL 18 volume with PostgreSQL 19.

## Run one toy independently

The repository is one web app with five self-contained routes, not five separate
servers. From a clean clone, start only the database and seed only the toy you want;
its page reads only its own schema. The development server still serves the other
route names, but those schemas will be empty until seeded.

```sh
git clone https://github.com/lucaswilliameufrasio/kyber-toys.git
cd kyber-toys
mise trust
mise install
docker compose up -d --build --wait db
mise exec -- npm ci
export DATABASE_URL=postgres://postgres:local-demo@127.0.0.1:55482/lab
mise exec -- node apps/web/src/cli.ts seed radar   # change this toy
mise exec -- npm run dev
```

Then open `http://localhost:5173/radar` (or the route for the seeded toy) and stop the
dev server with Ctrl+C.

| Toy | Seed command | Page |
| --- | --- | --- |
| Radar | `seed radar` | `/radar` |
| Pregão | `seed pregao` | `/pregao` |
| Fronteiras | `seed fronteiras` | `/fronteiras` |
| Formigueiro | `seed formigueiro` | `/formigueiro` |
| SQL Arcade | no fixture needed for the page; sessions create their own schema and role | `/sql-arcade` |

SQL Arcade's legacy `/api/sql-arcade` SSE stream uses `seed sql-arcade`; the workbench
itself uses disposable `arcade_<id>` schemas created by `POST /api/sql-arcade/sessions`.
It needs the demo PostgreSQL superuser to create session roles and schemas.

For a single toy with the Compose web service instead of `npm run dev`, the web
container runs `init all` at startup; seed/reset one toy afterwards with
`docker compose exec web node src/cli.ts reset radar` and
`docker compose exec web node src/cli.ts seed radar`.

## Verify reset and seed

Each `reset <toy>` recreates only that toy's schema empty; `seed <toy>` recreates and
restores only that toy's sample rows. Run these against the Compose lab:

```sh
docker compose exec web node src/cli.ts reset radar
docker compose exec web node src/cli.ts seed radar
mise exec -- node tests/cli.mjs
```

`tests/cli.mjs` uses a temporary database on the separate disposable port `55485` and
checks clean `init all`, repeated `init all` idempotence, per-toy reset isolation and
seed restoration. Sample output from the local run:

```text
$ mise exec -- node tests/streams.mjs
radar: snapshot → change → restored
pregao: snapshot → change → restored
fronteiras: snapshot → change → restored
formigueiro: snapshot → change → restored
sql-arcade: snapshot → change → restored
$ mise exec -- node tests/cli.mjs
cli: init idempotence, reset isolation and seed restoration ok
$ mise exec -- node tests/arcade.mjs
arcade: sandbox roles, SELECT/refusals, time/row limits, tenant separation and cleanup ok
```

An independent-run check also started the built Node server against five fresh temporary
databases, each containing only one toy fixture at a time. Each page returned HTTP 200 and
served its own stream (or disposable SQL Arcade session). The frontend checks run against
`http://127.0.0.1:55483/` in Firefox and Playwright at 1440 px and 390 px; the page and API
details are in [apps/web/README.md](../apps/web/README.md).

## Annotated SQL and limitations by toy

### Radar — `/radar`

Action: **Mover Lin** moves a simulated agent between `src/server.ts` and
`src/client.ts`, resolves or recreates the conflict with Ada, and advances token/cost
counters. Every open stream receives the new grouped result.

```sql
SELECT path,
       count(*)::int AS claims,
       (count(*) > 1)::int AS conflicts,          -- two agents on one file
       array_agg(agent ORDER BY agent) AS agents,
       sum(tokens)::int AS tokens,
       sum(cost_cents)::int AS cost_cents
FROM toys_radar.claims
GROUP BY path
ORDER BY claims DESC, tokens DESC, path;
```

Limitation: there is no real agent telemetry or event history. The timeline columns
represent files, not elapsed time, and the numbers are deterministic toy fixtures.

### Pregão — `/pregao`

Action: choose a price level, change quantity and submit a simulated buy or sell.
Pregão's book aggregate is:

```sql
SELECT side,
       price,
       coalesce(sum(quantity - filled), 0)::int AS remaining,
       count(*)::int AS orders
FROM toys_pregao.orders
WHERE status = 'open'
GROUP BY side, price
ORDER BY side, price DESC;
```

Matching runs in a transaction in `src/lib/server/market.ts`: crossing orders fill at
the resting order's price, in price/time order, skip self-trades and update the latest
candle bar.

Limitation: one fictional asset (`KYB3`), integer cents, three accounts and 60 seeded
one-minute candles. It is not a real exchange or investment tool; the tape shows
buyer and seller because trades do not record an aggressor flag.

### Fronteiras — `/fronteiras`

Action: choose **Norte**, **Sul** or **Leste**, select a dashed neutral land neighbor
and click **Expandir**. The live query runs under a role that can see only its own
territory and adjacent tiles:

```sql
-- Executed with kybersql sql.as({ role: 'frontier_north' })
SELECT x, y, owner, terrain
FROM toys_fronteiras.tiles
WHERE x BETWEEN 0 AND 6 AND y BETWEEN 0 AND 4
ORDER BY y, x;

-- RLS policy: owner = role OR orthogonally adjacent to a tile owned by role
-- Expansion (one atomic UPDATE; only one winner in a race):
UPDATE toys_fronteiras.tiles AS t
SET owner = 'north'
WHERE t.x = 2 AND t.y = 1
  AND t.owner = 'neutral' AND t.terrain <> 'water'
  AND EXISTS (
    SELECT 1 FROM toys_fronteiras.tiles AS n
    WHERE n.owner = 'north'
      AND abs(n.x - t.x) + abs(n.y - t.y) = 1
  );
```

Limitation: a 7 × 5 fixture map, three demo roles without authentication, and only
neutral non-water adjacent tiles are claimable. Visibility means own tiles plus
orthogonally adjacent tiles; a global ranking intentionally exposes only counts per
owner. Roles cannot write directly.

### Formigueiro — `/formigueiro`

Action: click a resident to inspect derived state and filter routes/feed; click
**Avançar 1 tick** or **Avançar 5 ticks**; click **Verificar replay**. The derived
state comes from a join/aggregate:

```sql
SELECT w.tick, w.seed, r.id, r.name, r.role, r.food, r.coins,
       count(t.id)::int AS trades,
       coalesce(sum(t.quantity), 0)::int AS traded,
       coalesce(sum(t.quantity * t.price), 0)::int AS volume
FROM toys_formigueiro.world w
CROSS JOIN toys_formigueiro.residents r
LEFT JOIN toys_formigueiro.trades t ON t.resident_id = r.id
GROUP BY w.tick, w.seed, r.id
ORDER BY r.id;

-- The feed is a separate append-only table; jobs and trades insert rows there.
-- Each tick chooses work and a trade from seed, tick and current balances.
```

Limitation: three residents, integer food/coins, seed `7` starting at tick `12`, no
wall clock and no external realism. Replay starts from the fixed initial fixture and
compares final resident balances for the current seed/tick; it is a deterministic
check, not a second live world.

### SQL Arcade — `/sql-arcade`

Action: click **Executar ao vivo**, then **Simular rodada** to insert a deterministic
game and watch the result update. The editor sends the SQL as JSON to a disposable
session; the server wraps it for the live watch:

```sql
SELECT p.name,
       sum(s.points)::int AS points,
       count(*)::int AS runs
FROM scores s
JOIN players p ON p.id = s.player_id
GROUP BY p.name
ORDER BY points DESC, p.name;

-- Server-side wrapper: only one read-only statement, and rows capped at 200 (+1 sentinel)
SELECT * FROM (<your SELECT>) AS sandbox_result LIMIT 201;
```

Each session gets a fresh NOLOGIN role with `USAGE` and `SELECT` only on its own
schema (`players`, `scores`) and a 500 ms per-query timeout. Refusals such as
`select now() as horario;` return `KYBER_REFUSED` with an explanation while the SQL
remains in the editor.

Limitation: this is a small single-server teaching sandbox, not a general SQL client
or multi-tenant production service. Only SELECT/WITH/TABLE/VALUES are accepted,
results over 200 rows are refused, sessions expire after 20 minutes of inactivity, and
the demo superuser creates/drops roles. The legacy `/api/sql-arcade` stream still
shows the small leaderboard fixture for the five-stream smoke test.
