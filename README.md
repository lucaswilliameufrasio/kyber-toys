# Kyber Toys

Five independent toy projects exploring [Kyber](https://github.com/reylosql/kyber), a PostgreSQL extension for live SQL. Unofficial, MIT licensed. The five live datasets share a SvelteKit server, and all five pages are working. Start with the [reproducible five-toy tour](docs/tour.md), or see the [visual directions](docs/visual-directions.md).

| Toy | Demo local | What changes on screen | SQL experiment |
| --- | --- | --- | --- |
| [Radar](https://github.com/lucaswilliameufrasio/kyber-toys/issues/2) | [`/radar`](http://127.0.0.1:55483/radar) | Two simulated agents claim the same file | Grouping and conflict counts |
| [Pregão](https://github.com/lucaswilliameufrasio/kyber-toys/issues/3) | [`/pregao`](http://127.0.0.1:55483/pregao) | Orders fill and price levels disappear | Ordered aggregates |
| [Fronteiras](https://github.com/lucaswilliameufrasio/kyber-toys/issues/4) | [`/fronteiras`](http://127.0.0.1:55483/fronteiras) | Adjacent tiles change owners | Viewport filters and row-level security |
| [Formigueiro](https://github.com/lucaswilliameufrasio/kyber-toys/issues/5) | [`/formigueiro`](http://127.0.0.1:55483/formigueiro) | Residents work and trade | Multi-table views driven by persisted ticks |
| [SQL Arcade](https://github.com/lucaswilliameufrasio/kyber-toys/issues/6) | [`/sql-arcade`](http://127.0.0.1:55483/sql-arcade) | A query result evolves as data changes | Disposable read-only sandboxes and explained refusals |

## Run the five live streams

Install [mise](https://mise.jdx.dev/) and Docker Compose. Run from the repository root with `DATABASE_URL` unset. [mise.toml](mise.toml) pins Node.js 26.15.0 LTS and npm 12.2.3. The disposable database listens only on loopback at port 55482.

```sh
mise trust
mise install
docker compose up -d --build --wait
mise exec -- npm ci
mise exec -- node tests/streams.mjs
```

Open the built interface at [http://127.0.0.1:55483/](http://127.0.0.1:55483/). The [Radar timeline](http://127.0.0.1:55483/radar) shows which files agents claim; **Mover Lin** moves one simulated agent and every open page updates. The [Pregão terminal](http://127.0.0.1:55483/pregao) combines a candle chart, order book, order ticket, trade tape and account balances. Orders are fictional simulated limit orders in cents. The [Fronteiras map](http://127.0.0.1:55483/fronteiras) renders terrain, ownership, legal neutral neighbors and a ranking; switch between **Norte**, **Sul** and **Leste** to see PostgreSQL row-level security change the snapshot and live deltas. Neutral adjacent tiles can be claimed, and simultaneous claims have a single winner. The [Formigueiro stage](http://127.0.0.1:55483/formigueiro) shows three residents, trade routes, derived population and money totals, a separate append-only event feed, deterministic tick controls and a replay check against the seed. The [SQL Arcade workbench](http://127.0.0.1:55483/sql-arcade) puts a SQL editor above a live result table in a disposable read-only sandbox; **Executar ao vivo** runs a SELECT, **Simular rodada** inserts a deterministic game, changed rows are highlighted, and refusals explain what Kyber or PostgreSQL rejected while keeping the SQL in the editor. Limits are 200 rows, 500 ms per query and a 20-minute inactive session that drops its schema and role.

Each `/api/<toy>` endpoint sends a snapshot followed by live changes. Open `curl -N http://127.0.0.1:55483/api/radar` in another terminal and run the stream test again to see the updates. The test changes one seeded value per toy and restores it. Stop curl with Ctrl+C.

If upgrading an older disposable database, reseed **only** the changed sample fixtures: `docker compose exec web node src/cli.ts seed radar,pregao,fronteiras,formigueiro`. Pregão includes accounts, trades and 60 seeded one-minute candle bars updated by fills; Fronteiras includes a larger 7 × 5 map with PostgreSQL roles and RLS; Formigueiro includes coins, tick/seed columns and an append-only events table. That command discards previous sample rows in those schemas. Fronteiras needs the cluster roles `frontier_north`, `frontier_south` and `frontier_east`; the fixture creates them idempotently using the demo superuser.

Startup initializes missing schemas only. To empty Radar and then restore its fixtures, run `docker compose exec web node src/cli.ts reset radar` then `docker compose exec web node src/cli.ts seed radar`. Reconnect any open streams for that toy. See the [API and dataset guide](apps/web/README.md) for all five routes.

## Local checks and standalone probe

For the probe alone, start just `docker compose up -d --build --wait db` and install dependencies as above.

```sh
mise exec -- npm run check
mise exec -- npm run build
mise exec -- npm run typecheck
mise exec -- npm run smoke
docker compose down -v
```

The probe watches `count` and `sum` on a uniquely named table. Expect `(0, 0)` at subscription and `(1, 42)` after the transaction commits. It waits for the transaction ID, closes the watch and drops its own table. The last command removes the local Compose lab data. Use only a disposable database.

The market, frontier, colony, Arcade and CLI integration tests each create their own temporary database on a separate disposable PostgreSQL 19 + Kyber instance at loopback port `55485`:

```sh
docker run --rm -d --name kt-tests -e POSTGRES_PASSWORD=local-demo -e POSTGRES_DB=lab \
  -p 127.0.0.1:55485:5432 kyber-toys-pg19-db:latest
mise exec -- node tests/market.mjs
mise exec -- node tests/fronteiras.mjs
mise exec -- node tests/formigueiro.mjs
mise exec -- node tests/arcade.mjs
mise exec -- node tests/cli.mjs
docker stop kt-tests
```

These tests cover order matching and rollback, RLS visibility and race expansion, deterministic ticks/feed/replay, SQL Arcade sandbox roles/SELECT/refusals/time and row limits/tenant separation/subscription cleanup, and init idempotence plus reset isolation. Start them only after PostgreSQL is accepting connections. The `sql-arcade` legacy API fixture is seeded by the CLI like the other toys; the `/sql-arcade` page creates its own disposable schema and role per session and does not depend on that legacy fixture.

## Design notes

The [database build](db/Dockerfile) pins the PostgreSQL 19.0 Alpine image by digest and Kyber 0.1.1 source by SHA-256. PostgreSQL 19 enables logical decoding on demand. The Compose project `kyber-toys-pg19` uses fresh storage; stop the old lab before starting this one and never mount a PostgreSQL 18 data directory into 19. The SvelteKit pages use custom components over the graphite tokens in [app.css](apps/web/src/app.css), with no UI kit or external fonts; see the [chosen directions](docs/visual-directions.md).

The [TypeScript driver](https://github.com/reylosql/kyber/blob/v0.1.1/kybersql/src/live.ts) handles subscriptions, decoding and resynchronization. Keep it on the server. The only open upstream issue found on 2026-12-16 was about [Drizzle v1](https://github.com/reylosql/kyber/issues/126); this probe uses the driver directly.

Live results describe **current state**. The [whitepaper](https://kybersql.com/whitepaper) explains why several commits may appear as one transition. Persist a separate history for trades or agent actions. In a local check `SELECT now()` was refused on first delivery (`0A000`): update a tick column instead of expecting the passage of time to invalidate a query.

See the [milestones](https://github.com/lucaswilliameufrasio/kyber-toys/milestones) and [Formicarium](https://github.com/lucaswilliameufrasio/formicarium), the separate Rust simulation and benchmark project.
