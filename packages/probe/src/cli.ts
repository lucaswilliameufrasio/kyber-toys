import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgres } from "kybersql";

const sql = postgres(
  process.env.DATABASE_URL ?? "postgres://postgres:local-demo@127.0.0.1:55482/lab",
  { isolateCancels: true },
);
const table = `toys_probe_${randomUUID().replaceAll("-", "")}`;
type AggregateRow = { count: number; total: number };

async function probe() {
  const query = sql<AggregateRow[]>`
    select count(*)::int as count, coalesce(sum(amount), 0)::int as total
    from ${sql(table)}
  `;
  const live = await query.watch({
    key: () => "aggregate",
    signal: AbortSignal.timeout(10_000),
  });

  try {
    const empty = [{ count: 0, total: 0 }];
    console.log("snapshot", live.initialData);
    assert.deepEqual(live.initialData, empty);

    const txid = await sql.begin(async (tx) => {
      const [row] = await tx<{ id: string }[]>`
        insert into ${tx(table)} (amount) values (42)
        returning pg_current_xact_id()::text as id
      `;
      assert.ok(row);
      assert.deepEqual(live.data, empty, "uncommitted row became visible");
      return row.id;
    });

    // Wait for this commit rather than guessing when the worker will catch up.
    await live.awaitTxId(txid, { timeout: 5_000 });
    console.log("after commit", live.data);
    assert.deepEqual(live.data, [{ count: 1, total: 42 }]);
    assert.deepEqual(live.initialData, empty);
  } finally {
    await live.close();
  }
}

try {
  await sql`create table ${sql(table)} (id serial primary key, amount integer not null)`;
  try {
    await probe();
  } finally {
    await sql`drop table ${sql(table)}`;
  }
} finally {
  await sql.end({ timeout: 5 });
}
