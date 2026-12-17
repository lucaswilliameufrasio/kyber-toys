import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { postgres } from "kybersql";

const BASE = "postgres://postgres:local-demo@127.0.0.1:55485";
const dbName = `kyber_toys_cli_${process.pid}_${Date.now()}`;
const admin = postgres(`${BASE}/postgres`, { idle_timeout: 5, onnotice: () => {} });
const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const cli = fileURLToPath(new URL("../apps/web/src/cli.ts", import.meta.url));

const fixtures = [
  { toy: "radar", table: "toys_radar.claims", count: 7 },
  { toy: "pregao", table: "toys_pregao.accounts", count: 3 },
  { toy: "fronteiras", table: "toys_fronteiras.tiles", count: 35 },
  { toy: "formigueiro", table: "toys_formigueiro.residents", count: 3 },
  { toy: "sql-arcade", table: "toys_sql_arcade.scores", count: 5 }
];

function runCli(url, command, target) {
  const result = spawnSync(process.execPath, [cli, command, target], {
    cwd: repoRoot,
    env: { ...process.env, DATABASE_URL: url },
    encoding: "utf8"
  });
  assert.equal(result.status, 0, `cli ${command} ${target}: ${result.stderr}`);
  return { stdout: result.stdout, stderr: result.stderr };
}

let sql;
try {
  await admin.unsafe(`create database "${dbName}"`);
  const url = `${BASE}/${dbName}`;
  sql = postgres(url, { idle_timeout: 5, onnotice: () => {} });

  async function count(table) {
    const rows = await sql.unsafe(`select count(*)::int as n from ${table}`);
    return rows[0].n;
  }

  // Compose startup runs init all; a second init must not overwrite existing data.
  const firstInit = runCli(url, "init", "all");
  for (const fixture of fixtures) {
    assert.match(firstInit.stdout, new RegExp(`seeded ${fixture.toy}`));
    assert.equal(await count(fixture.table), fixture.count, fixture.toy);
  }
  await sql.unsafe("update toys_radar.claims set tokens = tokens + 5 where id = 1");
  const beforeRepeat = await count("toys_pregao.accounts");
  const secondInit = runCli(url, "init", "all");
  assert.equal(secondInit.stdout, "");
  assert.equal((await sql.unsafe("select tokens from toys_radar.claims where id = 1"))[0].tokens, 7005);
  assert.equal(await count("toys_pregao.accounts"), beforeRepeat);

  // Each reset empties only its own schema; seed restores just that fixture.
  for (const fixture of fixtures) {
    const reset = runCli(url, "reset", fixture.toy);
    assert.match(reset.stdout, new RegExp(`reset ${fixture.toy}`));
    assert.equal(await count(fixture.table), 0, `${fixture.toy} after reset`);
    for (const other of fixtures) {
      if (other.toy === fixture.toy) {
        continue;
      }
      assert.equal(await count(other.table), other.count, `${other.toy} untouched by reset ${fixture.toy}`);
    }
    const seeded = runCli(url, "seed", fixture.toy);
    assert.match(seeded.stdout, new RegExp(`seeded ${fixture.toy}`));
    assert.equal(await count(fixture.table), fixture.count, `${fixture.toy} after seed`);
  }

  // The default priority dispatch also handles comma-separated targets.
  const comma = runCli(url, "reset", "radar,pregao");
  assert.match(comma.stdout, /reset radar/);
  assert.match(comma.stdout, /reset pregao/);
  assert.equal(await count("toys_radar.claims"), 0);
  assert.equal(await count("toys_pregao.accounts"), 0);
  assert.equal(await count("toys_fronteiras.tiles"), 35);

  console.log("cli: init idempotence, reset isolation and seed restoration ok");
} finally {
  await sql?.end({ timeout: 5 }).catch(() => {});
  await admin.unsafe(`drop database if exists "${dbName}" with (force)`).catch(() => {});
  await admin.end({ timeout: 5 }).catch(() => {});
}
