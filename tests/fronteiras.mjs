import assert from "node:assert/strict";
import { postgres } from "kybersql";

const BASE = "postgres://postgres:local-demo@127.0.0.1:55485";
const dbName = `kyber_toys_frontier_${process.pid}_${Date.now()}`;
const admin = postgres(`${BASE}/postgres`, { idle_timeout: 5, onnotice: () => {} });

let closeSql;

function deferredTimeout(ms) {
	let timer;
	const promise = new Promise((resolve) => {
		timer = setTimeout(() => resolve("timeout"), ms);
	});
	return { promise, cancel: () => clearTimeout(timer) };
}

async function postExpand(route, body) {
	const request = new Request("http://local/api/fronteiras/expand", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body)
	});
	const response = await route.POST({ request });
	return { status: response.status, body: await response.json() };
}

try {
	await admin.unsafe(`create database "${dbName}"`);
	process.env.DATABASE_URL = `${BASE}/${dbName}`;
	const db = await import("../apps/web/src/lib/server/db.ts");
	({ closeSql } = db);
	const sql = db.getSql();
	await sql.unsafe("create extension if not exists kyber");
	const frontiers = await import("../apps/web/src/lib/server/fronteiras.ts");
	const { TOYS } = await import("../apps/web/src/lib/server/toys.ts");
	const expandRoute = await import("../apps/web/src/routes/api/fronteiras/expand/+server.ts");
	const rankingRoute = await import("../apps/web/src/routes/api/fronteiras/ranking/+server.ts");

	await sql.unsafe("create schema toys_fronteiras");
	for (const statement of TOYS.fronteiras.createStatements) {
		await sql.unsafe(statement);
	}
	for (const statement of TOYS.fronteiras.seedStatements) {
		await sql.unsafe(statement);
	}

	const fullMap = "xMin=0&yMin=0&xMax=6&yMax=4";
	const visibleCoords = (role) =>
		new Set(
			frontiers.FRONTIER_TILES.filter((tile) => frontiers.isVisibleTo(tile, role)).map(
				(tile) => `${tile.x},${tile.y}`
			)
		);

	function watchAs(role) {
		const url = new URL(`http://local/api/fronteiras?role=${role}&${fullMap}`);
		return TOYS.fronteiras.watch(sql, { key: TOYS.fronteiras.key }, url);
	}

	const snapshots = new Map();
	for (const role of frontiers.FRONTIER_ROLES) {
		const live = await watchAs(role);
		try {
			const actual = new Set(live.initialData.map((row) => `${row.x},${row.y}`));
			const expected = visibleCoords(role);
			assert.deepEqual([...actual].sort(), [...expected].sort(), `${role} snapshot visibility`);
			snapshots.set(role, actual);
		} finally {
			await live.close();
		}
	}
	assert.ok(!snapshots.get("north").has("3,4"), "north must not see south interior");
	assert.ok(!snapshots.get("south").has("0,0"), "south must not see north interior");
	assert.ok(!snapshots.get("east").has("0,0"), "east must not see north interior");
	assert.notDeepEqual(snapshots.get("north"), snapshots.get("south"));

	await assert.rejects(
		async () => {
			const url = new URL(`http://local/api/fronteiras?role=west&${fullMap}`);
			return TOYS.fronteiras.watch(sql, { key: TOYS.fronteiras.key }, url);
		},
		/role must be north, south or east/
	);

	// Hidden edits produce no live delivery to a role that cannot see the tile.
	{
		const live = await watchAs("north");
		const iterator = live.batches()[Symbol.asyncIterator]();
		await sql.unsafe("update toys_fronteiras.tiles set terrain = 'field' where x = 3 and y = 4");
		const pending = iterator.next().then(
			() => "batch",
			() => "closed"
		);
		const timer = deferredTimeout(600);
		const outcome = await Promise.race([pending, timer.promise]);
		timer.cancel();
		assert.equal(outcome, "timeout", "hidden tile update must not reach the north stream");
		await live.close();
	}

	// A visible commit delivers only visible rows, and does not leak hidden edit payloads.
	{
		const live = await watchAs("north");
		const iterator = live.batches()[Symbol.asyncIterator]();
		await sql.unsafe("update toys_fronteiras.tiles set terrain = 'hill' where x = 0 and y = 0");
		const timer = deferredTimeout(2500);
		const outcome = await Promise.race([iterator.next(), timer.promise]);
		timer.cancel();
		assert.notEqual(outcome, "timeout", "visible update should be delivered");
		assert.ok(!outcome.done);
		const batch = outcome.value;
		assert.ok(batch.value.some((row) => row.x === 0 && row.y === 0 && row.terrain === "hill"));
		const returned = new Set(batch.value.map((row) => `${row.x},${row.y}`));
		for (const coord of returned) {
			assert.ok(visibleCoords("north").has(coord), `unexpected visible coordinate ${coord}`);
		}
		assert.ok(!JSON.stringify(batch.events ?? []).includes('"x":3,"y":4'));
		await live.close();
	}

	// A role connection can read but cannot write the table directly.
	await assert.rejects(
		async () => {
			const north = sql.as({ role: "frontier_north" });
			await north`update toys_fronteiras.tiles set owner = 'north' where x = 4 and y = 3`;
		},
		/permission denied/
	);

	const baseline = new Map(frontiers.FRONTIER_ROLES.map((role) => [role, 0]));
	let neutralBaseline = 0;
	for (const tile of frontiers.FRONTIER_TILES) {
		if (tile.owner === "neutral") {
			neutralBaseline += 1;
		} else {
			baseline.set(tile.owner, (baseline.get(tile.owner) ?? 0) + 1);
		}
	}

	// South and east race for the neutral land tile (4,3): exactly one winner.
	const race = await Promise.all([
		postExpand(expandRoute, { role: "south", x: 4, y: 3 }),
		postExpand(expandRoute, { role: "east", x: 4, y: 3 })
	]);
	assert.deepEqual(race.map((result) => result.status).sort(), [201, 409]);
	const winner = race.find((result) => result.status === 201).body.tile.owner;
	assert.ok(winner === "south" || winner === "east");
	const loser = race.find((result) => result.status === 409);
	assert.deepEqual(loser.body, { error: "Tile is not available for expansion" });
	const [stored] = await sql.unsafe("select owner from toys_fronteiras.tiles where x = 4 and y = 3");
	assert.equal(stored.owner, winner);

	const rankingResponse = await rankingRoute.GET();
	assert.equal(rankingResponse.status, 200);
	const { ranking } = await rankingResponse.json();
	const byOwner = new Map(ranking.map((row) => [row.owner, row.tiles]));
	assert.equal(byOwner.get(winner), baseline.get(winner) + 1);
	assert.equal(byOwner.get("neutral"), neutralBaseline - 1);
	assert.equal(byOwner.get(loser === race[0] ? "south" : "east"), baseline.get(loser === race[0] ? "south" : "east"));

	const winnerWatch = await watchAs(winner);
	try {
		assert.ok(
			winnerWatch.initialData.some(
				(row) => row.x === 4 && row.y === 3 && row.owner === winner
			),
			"viewport watch reflects the committed winner"
		);
	} finally {
		await winnerWatch.close();
	}

	// Water and non-adjacent/hidden coordinates are refused with a generic message.
	const water = await postExpand(expandRoute, { role: "east", x: 3, y: 1 });
	assert.equal(water.status, 409);
	assert.deepEqual(water.body, { error: "Tile is not available for expansion" });
	const hidden = await postExpand(expandRoute, { role: "north", x: 3, y: 4 });
	assert.equal(hidden.status, 409);
	assert.deepEqual(hidden.body, { error: "Tile is not available for expansion" });
	const invalidRole = await postExpand(expandRoute, { role: "west", x: 4, y: 3 });
	assert.equal(invalidRole.status, 400);
	const invalidCoord = await postExpand(expandRoute, { role: "north", x: "2", y: 1 });
	assert.equal(invalidCoord.status, 400);

	console.log("frontier: RLS visibility, hidden edits, race expansion, ranking and viewport ok");
} finally {
	await closeSql?.().catch(() => {});
	await admin.unsafe(`drop database if exists "${dbName}" with (force)`).catch(() => {});
	await admin.end({ timeout: 5 }).catch(() => {});
}
