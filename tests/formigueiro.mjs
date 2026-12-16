import assert from "node:assert/strict";
import { postgres } from "kybersql";

const BASE = "postgres://postgres:local-demo@127.0.0.1:55485";
const dbName = `kyber_toys_colony_${process.pid}_${Date.now()}`;
const admin = postgres(`${BASE}/postgres`, { idle_timeout: 5, onnotice: () => {} });

let closeSql;

async function postStep(route, body) {
	const request = new Request("http://local/api/formigueiro/step", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body)
	});
	const response = await route.POST({ request });
	return { status: response.status, body: await response.json() };
}

async function getFeed(route, after) {
	const url = new URL("http://local/api/formigueiro/feed");
	if (after !== undefined) {
		url.searchParams.set("after", String(after));
	}
	const response = await route.GET({ url });
	return { status: response.status, body: await response.json() };
}

try {
	await admin.unsafe(`create database "${dbName}"`);
	process.env.DATABASE_URL = `${BASE}/${dbName}`;
	const db = await import("../apps/web/src/lib/server/db.ts");
	({ closeSql } = db);
	const sql = db.getSql();
	await sql.unsafe("create extension if not exists kyber");
	const colony = await import("../apps/web/src/lib/server/colony.ts");
	const { TOYS } = await import("../apps/web/src/lib/server/toys.ts");
	const stepRoute = await import("../apps/web/src/routes/api/formigueiro/step/+server.ts");
	const feedRoute = await import("../apps/web/src/routes/api/formigueiro/feed/+server.ts");
	const replayRoute = await import("../apps/web/src/routes/api/formigueiro/replay/+server.ts");

	await sql.unsafe("create schema toys_formigueiro");
	for (const statement of TOYS.formigueiro.createStatements) {
		await sql.unsafe(statement);
	}
	for (const statement of TOYS.formigueiro.seedStatements) {
		await sql.unsafe(statement);
	}

	// Pure replay is deterministic and matches the starting balances.
	const first = colony.simulateTown(colony.TOWN_SEED, 5);
	const second = colony.simulateTown(colony.TOWN_SEED, 5);
	assert.deepEqual(first, second);
	assert.equal(first.tick, 17);
	assert.deepEqual(
		first.residents.map(({ name, food, coins }) => ({ name, food, coins })),
		[
			{ name: "Amber", food: 20, coins: 20 },
			{ name: "Bark", food: 6, coins: 53 },
			{ name: "Cinder", food: 25, coins: 27 }
		]
	);

	const initialFeed = await getFeed(feedRoute);
	assert.equal(initialFeed.status, 200);
	assert.equal(initialFeed.body.events.length, 3);
	assert.equal(initialFeed.body.events[0].kind, "trade");
	assert.equal(initialFeed.body.events[0].tick, 12);

	// Advance three ticks through the real route and compare derived state to pure replay.
	const stepped = await postStep(stepRoute, { ticks: 3 });
	assert.equal(stepped.status, 200);
	assert.deepEqual(stepped.body, { tick: 15, applied: 3 });
	const pureAfterThree = colony.simulateTown(colony.TOWN_SEED, 3);
	assert.equal(pureAfterThree.tick, 15);

	const live = await TOYS.formigueiro.watch(sql, { key: TOYS.formigueiro.key });
	try {
		const rows = live.initialData;
		assert.equal(rows.length, 3);
		assert.ok(rows.every((row) => row.tick === 15));
		assert.deepEqual(
			rows.map(({ name, food, coins }) => ({ name, food, coins })),
			pureAfterThree.residents.map(({ name, food, coins }) => ({ name, food, coins }))
		);
		const sales = rows.map((row) => row.trades);
		assert.equal(sales.reduce((sum, count) => sum + count, 0), pureAfterThree.trades.length);
		const volume = rows.map((row) => row.volume);
		assert.equal(
			volume.reduce((sum, value) => sum + value, 0),
			pureAfterThree.trades.reduce((sum, trade) => sum + trade.quantity * trade.price, 0)
		);
		const amber = rows.find((row) => row.name === "Amber");
		const amberSales = pureAfterThree.trades.filter((trade) => trade.sellerId === 1);
		assert.equal(amber.trades, amberSales.length);
		assert.equal(
			amber.volume,
			amberSales.reduce((sum, trade) => sum + trade.quantity * trade.price, 0)
		);
	} finally {
		await live.close();
	}

	const afterThree = await getFeed(feedRoute, 3);
	assert.equal(afterThree.status, 200);
	assert.ok(afterThree.body.events.length > 0);
	assert.ok(afterThree.body.events.every((event) => event.id > 3));
	assert.equal(afterThree.body.events[0].tick, 15);
	const allFeed = await getFeed(feedRoute);
	assert.equal(
		allFeed.body.events.length,
		pureAfterThree.events.length - colony.INITIAL_EVENTS.length + 3
	);
	assert.equal((await getFeed(feedRoute, "bad")).status, 400);

	const replay = await replayRoute.POST();
	assert.equal(replay.status, 200);
	const replayBody = await replay.json();
	assert.equal(replayBody.seed, colony.TOWN_SEED);
	assert.equal(replayBody.ticks, 3);
	assert.equal(replayBody.matches, true);
	assert.deepEqual(replayBody.expected, replayBody.actual);

	// Changing a balance without the deterministic log is detected, and feed stays separate.
	const [amberBefore] = await sql.unsafe(
		"select coins from toys_formigueiro.residents where id = 1"
	);
	await sql.unsafe("update toys_formigueiro.residents set coins = coins + 1 where id = 1");
	const mismatchResponse = await replayRoute.POST();
	const mismatch = await mismatchResponse.json();
	assert.equal(mismatch.matches, false);
	assert.equal((await getFeed(feedRoute)).body.events.length, allFeed.body.events.length);
	await sql.unsafe("update toys_formigueiro.residents set coins = $1 where id = 1", [
		amberBefore.coins
	]);
	assert.equal((await (await replayRoute.POST()).json()).matches, true);

	// Invalid tick counts do not change state.
	for (const ticks of [0, -1, 11, 1.5, "2"]) {
		const invalid = await postStep(stepRoute, { ticks });
		assert.equal(invalid.status, 400, String(ticks));
	}
	const beforeInvalid = await sql.unsafe("select tick from toys_formigueiro.world where id = 1");
	assert.equal(beforeInvalid[0].tick, 15);

	// Concurrent steps serialize through the advisory lock; no update is lost.
	const concurrent = await Promise.all(
		Array.from({ length: 5 }, () => postStep(stepRoute, { ticks: 1 }))
	);
	assert.ok(concurrent.every((result) => result.status === 200));
	const afterConcurrent = await sql.unsafe("select tick from toys_formigueiro.world where id = 1");
	assert.equal(afterConcurrent[0].tick, 20);
	const finalReplay = await (await replayRoute.POST()).json();
	assert.equal(finalReplay.ticks, 8);
	assert.equal(finalReplay.matches, true);
	const pureAfterEight = colony.simulateTown(colony.TOWN_SEED, 8);
	assert.deepEqual(finalReplay.actual, pureAfterEight.residents.map(({ id, name, food, coins }) => ({ id, name, food, coins })));

	console.log("colony: deterministic ticks, joins/aggregates, feed separation and replay ok");
} finally {
	await closeSql?.().catch(() => {});
	await admin.unsafe(`drop database if exists "${dbName}" with (force)`).catch(() => {});
	await admin.end({ timeout: 5 }).catch(() => {});
}
