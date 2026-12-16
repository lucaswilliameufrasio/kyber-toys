// Against the seeded Compose lab only. Each mutation is reversed after observation.
import assert from "node:assert/strict";
import { postgres } from "kybersql";

const sql = postgres("postgres://postgres:local-demo@127.0.0.1:55482/lab");
const api = "http://127.0.0.1:55483/api";
const cases = [
  ["radar", "radar", "toys_radar.claims", "id=1", "path", "test/stream.ts",
    rows => rows.some(row => row.path === "test/stream.ts")],
  ["pregao", "pregao", "toys_pregao.orders", "id=1", "filled", 3,
    rows => rows.some(row => row.price === 100 && row.remaining === 12)],
  ["fronteiras", "fronteiras?role=north&xMin=0&yMin=0&xMax=6&yMax=4", "toys_fronteiras.tiles", "x=0 and y=0", "terrain", "hill",
    rows => rows.some(row => row.x === 0 && row.y === 0 && row.terrain === "hill")],
  ["formigueiro", "formigueiro", "toys_formigueiro.world", "id=1", "tick", 13,
    rows => rows.length > 0 && rows.every(row => row.tick === 13)],
  ["sql-arcade", "sql-arcade", "toys_sql_arcade.scores", "id=1", "points", 300,
    rows => rows[0]?.player === "ada" && rows[0].total === 480],
];

async function* events(response) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^text\/event-stream/);
  let buffer = "";
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const frames = buffer.split("\n\n");
    buffer = frames.pop();
    for (const frame of frames) {
      const data = frame.split("\n").find(line => line.startsWith("data:"));
      if (data) {
        yield JSON.parse(data.slice(5));
      }
    }
  }
}

async function check([toy, path, table, where, column, value, matches]) {
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
  const stream = events(await fetch(`${api}/${path}`, { signal }));
  try {
    const { value: snapshot } = await stream.next();
    assert.equal(snapshot.toy, toy);
    assert.equal(snapshot.type, "snapshot");
    assert.ok(snapshot.data.length && !matches(snapshot.data), `Reseed ${toy} first`);
    // Identifiers and predicates come exclusively from the fixed fixtures above.
    const [{ previous }] = await sql.unsafe(`select ${column} as previous from ${table} where ${where}`);
    const update = `update ${table} set ${column} = $1 where ${where}`;
    await sql.unsafe(update, [value]);
    try {
      const { value: change } = await stream.next();
      assert.equal(change.type, "change");
      assert.equal(change.toy, toy);
      assert.ok(matches(change.data), toy);
      assert.ok(change.changes.length > 0);
    } finally {
      await sql.unsafe(update, [previous]);
    }
    const { value: restored } = await stream.next();
    assert.deepEqual(restored.data, snapshot.data);
    console.log(`${toy}: snapshot → change → restored`);
  } finally {
    await stream.return();
    controller.abort();
  }
}

try {
  for (const fixture of cases) {
    await check(fixture);
  }
} finally {
  await sql.end({ timeout: 5 });
}
