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
