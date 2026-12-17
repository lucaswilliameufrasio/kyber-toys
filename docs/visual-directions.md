# Layout studies · 2026-12-16

Owner selected the hybrid layout. The choice covers composition, not palette or type. [Grayscale comparison board](https://stitch.withgoogle.com/projects/18077315006072222007).

## Two ways to inspect the same change

Radar fixture: Ada and Lin both claim `server.ts`. One conflict; the action is **Inspect**.

- **T1 · Workbench.** Group rows by file, expand the conflicting agents inline, show the associated SQL and result below. The first fact is *which file*. Fits developer investigation and wide result sets. Narrow layout: show the file and count first; expand agents before opening SQL.
- **T2 · Live stage.** Agent lanes dominate, with a conflict marker where activity overlaps. A narrow event rail gives the sequence. The first fact is *when they collided*. Better for demonstration; scanning many files takes more navigation. Narrow layout: convert lanes to an ordered event list.

Decision: T1 for Radar, Pregão and SQL Arcade; T2 for Fronteiras and Formigueiro. Share navigation and connection status across both layouts.

## Evidence and checks

The observations below concern visible structure only. Dribbble and Pinterest did not return inspectable shots; these shipped examples supplied the evidence instead.

| Toy | Reference and observed trait | Transfer and limit | Check |
| --- | --- | --- | --- |
| Radar | [Grafana nested table](https://grafana.com/docs/grafana/latest/panels-visualizations/visualizations/table/): two expanded state groups, repeated column labels, numbers aligned right | Group by disputed file, not by a generic status; avoid duplicating metrics | Find both claimants without changing pages |
| Pregão | [TradingView depth of market](https://www.tradingview.com/support/solutions/43000516459-depth-of-market-dom-what-it-is-and-how-traders-can-use-it/): price ladder between bid and ask sizes | Align levels and label each side; omit broker controls | Read spread and identify a filled level without color |
| Fronteiras | [Wesnoth terrain](https://www.wesnoth.org/start/1.18/images/start-4.jpg): continuous terrain with relief and clear land/water boundaries | Separate legal neighbors from ownership; do not reuse tiles or artwork | Identify a valid adjacent tile at overview zoom |
| Formigueiro | [OpenTTD settlement](https://www.openttd.org/screenshots/1.9-alexthedacian_1.png): routes visibly connect production sites | Trace one resident's trip; hide unrelated traffic when inspecting. No copied sprites | Trace a change in stock to a resident and tick |
| SQL Arcade | [DBeaver SQL editor](https://dbeaver.com/docs/dbeaver/images/ug/SQL-Editor.png): editor above a tabular result, roughly half the working height each | Keep the query visible during updates; remove peripheral toolbars | Identify the changed row and recover from a refusal without losing SQL |

Next comparison: test 1440 and 390 px widths with identical data, then disconnect, reconnect, empty, overflow and error states. The concept board is not evidence of responsive behavior.

## Selected implementations · 2026-12-16

The owner reviewed four interactive layout studies with the same fixture: A table,
B graph, C focus and D trading terminal. After a second review that separated
layout from color, the owner selected **B for Radar** and **D for Pregão**. Both
are implemented at `/radar` and `/pregao`.

### Shared visual tokens

The approved finish is graphite, with blue for navigation and actions, teal for
rising prices, pink-red for falling prices and amber for conflicts. Tokens live
in `apps/web/src/app.css`. Body text uses the system sans stack with tabular
numbers; prices, tables and SQL use a monospace stack. No external font is
required. The palette and type are shared, but the two compositions differ.

### Radar · B, agent timeline

Inspired by the comparison study, the page keeps the agent lanes, file blocks,
selected-file readout and SQL inspector. Agent lanes are the first thing on the
page; conflicts appear as amber blocks and a conflict list rather than a generic
status column. **The lane columns represent files, not elapsed time.** The Radar
schema stores current claims only, so no synthetic event history or timestamps
are shown. Selecting a block updates the readout with the real agents, tokens
and cost for that file.

### Pregão · D, trading terminal

The owner pointed to paid desktop day-trading software as the reference. The
[Interactive Brokers Trader Workstation screenshot](https://www.interactivebrokers.com/en/trading/tws.php)
was inspected for composition: chart at the center, price ladder beside it,
order entry at hand, and tape/depth panels below. Nelogica Profit Pro was named
by the owner; its site returned HTTP 403, so it was not inspected directly. No
layout, artwork or colors were copied.

The implemented terminal keeps price and volume candles on the left, the live
order-book ladder in the middle and a bounded order ticket on the right. Below
are the real trade tape, cumulative depth and trade-volume direction. Unlike the
mockup, the chart uses 60 seeded one-minute fixture bars plus the latest fills;
the tape shows buyer and seller because trades do not store an aggressor flag.
Price, account, book and trade values come from the local simulated market, not
a real exchange.

### Checks

Firefox and Playwright checks on the built Compose app cover live updates after
`Mover Lin`, an order that fills against the resting ask, an insufficient-shares
refusal without balance changes, chart period switching, and 390 px layouts
without page-level horizontal overflow. The protocol and market rollback checks
remain separate in `tests/streams.mjs` and `tests/market.mjs`.

## Live stage implementations · Fronteiras and Formigueiro

After Radar and Pregão were published, the owner approved proceeding with the
remaining T2 live-stage toys. Both pages reuse the graphite tokens, system sans
with tabular numbers, and monospace for coordinates, SQL and metrics. The
composition and the data-honesty rules differ by toy.

### Fronteiras · T2 live stage map

The stage is a 7 × 5 terrain grid built from CSS patterns and custom inline SVG
icons (forest, fields, hill, water), not copied artwork. Ownership is carried by
an owner-colored border and initial badge in addition to tint, so the map does
not rely on color alone. Legal neutral neighbors get a dashed gold outline and a
plus marker; cells outside the selected role's RLS view render as fog. A narrow
rail holds the fixed tile inspector and global ranking, while a command bar
switches the role (Norte, Sul, Leste) and viewport (full map or central frontier).
The inspector separates four cases: own territory, visible neighboring enemy
territory, neutral land, and unclaimable water. The SQL panel explains the
`sql.as({ role })` identity and RLS policy.

The earlier [Wesnoth terrain reference](https://www.wesnoth.org/start/1.18/images/start-4.jpg)
informed the continuous land/water separation only. The honest limit is that
visibility means own tiles plus orthogonally adjacent tiles; the map does not
claim to store realistic terrain generation or history. Expansion is one
conditional `UPDATE` on a neutral, non-water neighbor, so a race has one winner.
The ranking is a separate global count; hidden tile positions never appear in
the role stream, including hidden edit tests.

### Formigueiro · T2 live stage settlement

The stage places three resident nodes over a subtle settlement grid, connected
by curved routes. Recent trade routes are highlighted as dashed gold lines.
Selecting a resident outlines that node, dims the others, hides unrelated routes
and filters the feed; the inspector shows that resident's derived stock, money
and sales totals. A separate feed rail shows append-only tick-badged events
(job or trade) with resident names and amounts. The command bar advances one or
five ticks and runs a replay check. A stats strip shows population, food, coins
and tick; the SQL panel shows the join/aggregate query and notes that feed rows
come from a separate table.

The earlier [OpenTTD settlement reference](https://www.openttd.org/screenshots/1.9-alexthedacian_1.png)
informed routes connecting production sites and hiding unrelated traffic while
inspecting. No sprites or artwork were reused. The town uses seed `7` starting at
tick `12`, integer food/coins and deterministic job/trade choices from seed, tick
and balances; it does not use wall time. Replay compares final balances for the
current seed and elapsed ticks, and detects an out-of-band balance change.

### Checks

Playwright checks at 1440 px and 390 px cover no page-level horizontal overflow.
Fronteiras checks cover role-switch RLS counts, viewport change, selecting a legal
neighbor, expansion updating map and ranking live, and the SQL panel. Formigueiro
checks cover resident selection filtering unrelated routes/feed, advancing five
ticks updating derived totals and feed, and replay matching final balances.
Automated suites cover RLS hidden snapshots/edits, race expansion and rank,
deterministic pure replay, invalid tick counts, feed separation, concurrent step
serialization, and the existing market/stream checks.

## SQL Arcade · T1 workbench implementation

The owner selected **T1 · Workbench** for SQL Arcade. The earlier
[DBeaver SQL editor reference](https://dbeaver.com/docs/dbeaver/images/ug/SQL-Editor.png)
was kept as the composition reference: a dark monospace editor above a tabular result,
roughly half the working height each, with one compact toolbar instead of peripheral
side panels. The implementation reuses the same graphite tokens, so metadata and errors
stay in the same visual language as the four other toys.

The editor card contains a resizable textarea, a small example selector, **Simular
rodada** and the primary **Executar ao vivo** action (Ctrl/⌘+Enter also runs). The
result card below keeps a status line, row count and a scrollable table; new or changed
rows between deliveries are tinted teal with a left bar, and a summary line names how
many rows changed. A refusal occupies the result area instead of replacing the editor:
the code, title, plain-language explanation, expandable raw server message and a note
that the SQL was preserved are shown together. A 0-row result still says the query is
accepted and live. On mobile the same single column stacks actions and keeps the table
inside its own horizontal scroller, with no page-level overflow.

The chosen limits are visible in the footer and notes: 200 rows, 500 ms per query and
20 minutes of inactivity for a disposable session. The page was checked at 1440 px and
390 px: initial session, aggregate result, **Simular rodada** changing one row,
`select now()` refusal with preserved SQL, recovery with another example, **Nova
sessão**, navigation cleanup, and subscription release. The automated Arcade suite
checks the backend limits, tenant separation and cleanup independently.
