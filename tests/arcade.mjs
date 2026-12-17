import assert from "node:assert/strict";
import { postgres } from "kybersql";

const BASE = "postgres://postgres:local-demo@127.0.0.1:55485";
const dbName = `kyber_toys_arcade_${process.pid}_${Date.now()}`;
const admin = postgres(`${BASE}/postgres`, { idle_timeout: 5, onnotice: () => {} });

let closeSql;

function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

async function postQuery(route, sessionId, sql) {
	const request = new Request("http://local/queries", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ sql })
	});
	const response = await route.POST({ request, params: { sessionId } });
	return { status: response.status, body: await response.json() };
}

async function openStream(route, streamId, signal) {
	const request = new Request(`http://local/api/sql-arcade/streams/${streamId}`, { signal });
	const response = route.GET({
		request,
		params: { streamId },
		url: new URL(request.url)
	});
	return response;
}

async function* events(response) {
	if (!(response instanceof Response)) {
		throw new TypeError("expected a Response");
	}
	let buffer = "";
	for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
		buffer += chunk;
		const frames = buffer.split("\n\n");
		buffer = frames.pop();
		for (const frame of frames) {
			const data = frame.split("\n").find((line) => line.startsWith("data:"));
			if (data) {
				yield JSON.parse(data.slice(5));
			}
		}
	}
}

async function deleteSession(route, sessionId) {
	const request = new Request(`http://local/sessions/${sessionId}`, { method: "DELETE" });
	const response = await route.DELETE({ request, params: { sessionId } });
	return { status: response.status, body: await response.json() };
}

try {
	await admin.unsafe(`create database "${dbName}"`);
	process.env.DATABASE_URL = `${BASE}/${dbName}`;
	const db = await import("../apps/web/src/lib/server/db.ts");
	({ closeSql } = db);
	const sql = db.getSql();
	await sql.unsafe("create extension if not exists kyber");
	const sessionsRoute = await import("../apps/web/src/routes/api/sql-arcade/sessions/+server.ts");
	const sessionDeleteRoute = await import(
		"../apps/web/src/routes/api/sql-arcade/sessions/[sessionId]/+server.ts"
	);
	const queryRoute = await import(
		"../apps/web/src/routes/api/sql-arcade/sessions/[sessionId]/queries/+server.ts"
	);
	const simulateRoute = await import(
		"../apps/web/src/routes/api/sql-arcade/sessions/[sessionId]/simulate/+server.ts"
	);
	const streamRoute = await import(
		"../apps/web/src/routes/api/sql-arcade/streams/[streamId]/+server.ts"
	);

	const sessionAResponse = await sessionsRoute.POST();
	assert.equal(sessionAResponse.status, 201);
	const sessionA = await sessionAResponse.json();
	const sessionBResponse = await sessionsRoute.POST();
	assert.equal(sessionBResponse.status, 201);
	const sessionB = await sessionBResponse.json();
	assert.match(sessionA.sessionId, /^[0-9a-f]{48}$/);
	assert.notEqual(sessionA.sessionId, sessionB.sessionId);
	assert.equal(sessionA.limits.maxRows, 200);
	assert.equal(sessionA.limits.timeoutMs, 500);
	assert.deepEqual(sessionA.tables, ["players", "scores"]);
	const schemaA = `arcade_${sessionA.sessionId.slice(0, 16)}`;
	const schemaB = `arcade_${sessionB.sessionId.slice(0, 16)}`;
	const roleA = `sql_arcade_${sessionA.sessionId.slice(0, 16)}`;
	const roleB = `sql_arcade_${sessionB.sessionId.slice(0, 16)}`;

	// Supported SELECT with a join and aggregate.
	const aggregateSql = `select p.name, sum(s.points)::int as points, count(*)::int as runs
from scores s join players p on p.id = s.player_id
group by p.name order by points desc, p.name`;
	const initialQuery = await postQuery(queryRoute, sessionA.sessionId, aggregateSql);
	assert.equal(initialQuery.status, 200, JSON.stringify(initialQuery.body));
	assert.equal(initialQuery.body.rowCount, 3);
	assert.deepEqual(initialQuery.body.columns, ["name", "points", "runs"]);
	assert.deepEqual(initialQuery.body.rows, [
		{ name: "grace", points: 360, runs: 2 },
		{ name: "ada", points: 300, runs: 2 },
		{ name: "linus", points: 140, runs: 1 }
	]);
	assert.match(initialQuery.body.streamId, /^[0-9a-f]{32}$/);

	// Live stream: snapshot, then one simulated game changes the aggregate.
	const controllerA = new AbortController();
	const streamA = await openStream(streamRoute, initialQuery.body.streamId, controllerA.signal);
	assert.ok(streamA instanceof Response);
	assert.equal(streamA.status, 200);
	const streamAEvents = events(streamA);
	const snapshotA = (await streamAEvents.next()).value;
	assert.equal(snapshotA.type, "snapshot");
	assert.deepEqual(snapshotA.data, initialQuery.body.rows);

	const countQueryB = await postQuery(queryRoute, sessionB.sessionId, "select count(*)::int as n from scores");
	assert.equal(countQueryB.status, 200);
	assert.deepEqual(countQueryB.body.rows, [{ n: 5 }]);

	const simulateRequest = new Request("http://local/simulate", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: "{}"
	});
	const simulatedResponse = await simulateRoute.POST({
		request: simulateRequest,
		params: { sessionId: sessionA.sessionId }
	});
	assert.equal(simulatedResponse.status, 201);
	const { game } = await simulatedResponse.json();
	assert.equal(game.id, 6);
	assert.ok(game.playerId >= 1 && game.playerId <= 3);

	const changeA = (await streamAEvents.next()).value;
	assert.equal(changeA.type, "change");
	assert.ok(changeA.rowCount === 3);
	assert.deepEqual(changeA.columns, ["name", "points", "runs"]);
	assert.ok(changeA.txids.length > 0);
	const gamePlayerName = game.playerId === 1 ? "ada" : game.playerId === 2 ? "grace" : "linus";
	const updatedRow = changeA.data.find((row) => row.name === gamePlayerName);
	assert.ok(updatedRow);
	assert.equal(
		updatedRow.points,
		(gamePlayerName === "ada" ? 300 : gamePlayerName === "grace" ? 360 : 140) + game.points
	);
	await streamAEvents.return();

	const countAfterB = await postQuery(
		queryRoute,
		sessionB.sessionId,
		"select count(*)::int as n from scores"
	);
	assert.equal(countAfterB.status, 200);
	assert.deepEqual(countAfterB.body.rows, [{ n: 5 }]);

	// Cross-tenant access is refused; session A never sees session B's schema.
	const crossTenant = await postQuery(
		queryRoute,
		sessionA.sessionId,
		`select * from ${schemaB}.scores`
	);
	assert.ok([400, 422].includes(crossTenant.status), JSON.stringify(crossTenant.body));
	assert.equal(crossTenant.body.code, "PERMISSION_DENIED", JSON.stringify(crossTenant.body));
	assert.equal(crossTenant.body.rows, undefined);

	// Supported SELECT result is a list of rows with no extra mutation.
	const playersQuery = await postQuery(
		queryRoute,
		sessionA.sessionId,
		"select name, team from players order by id"
	);
	assert.equal(playersQuery.status, 200);
	assert.equal(playersQuery.body.rows.length, 3);

	// Kyber refusals explain non-deterministic constructs.
	const refused = await postQuery(
		queryRoute,
		sessionA.sessionId,
		"select now() as horario"
	);
	assert.equal(refused.status, 422, JSON.stringify(refused.body));
	assert.equal(refused.body.code, "KYBER_REFUSED", JSON.stringify(refused.body));
	assert.match(refused.body.explanation, /Kyber/);
	const refusedRandom = await postQuery(
		queryRoute,
		sessionA.sessionId,
		"select random() as valor"
	);
	assert.equal(refusedRandom.status, 422, JSON.stringify(refusedRandom.body));
	assert.equal(refusedRandom.body.code, "KYBER_REFUSED");

	const writeAttempt = await postQuery(
		queryRoute,
		sessionA.sessionId,
		"delete from scores returning id"
	);
	assert.equal(writeAttempt.status, 400);
	assert.equal(writeAttempt.body.code, "UNSUPPORTED_STATEMENT");

	const syntaxError = await postQuery(queryRoute, sessionA.sessionId, "select * from scores where");
	assert.equal(syntaxError.status, 400, JSON.stringify(syntaxError.body));
	assert.equal(syntaxError.body.code, "SYNTAX_ERROR");

	// Time limit: an intentionally explosive aggregate is cancelled near the 500 ms role limit.
	const timeoutStarted = Date.now();
	const slowQuery = await postQuery(
		queryRoute,
		sessionA.sessionId,
		"select count(*)::int as n from scores a, scores b, scores c, scores d, scores e, scores f, scores g, scores h, scores i, scores j, scores k, scores l, scores m, scores n, scores o, scores p, scores q, scores r"
	);
	const timeoutElapsed = Date.now() - timeoutStarted;
	assert.equal(slowQuery.status, 408, JSON.stringify(slowQuery.body));
	assert.equal(slowQuery.body.code, "QUERY_TIMEOUT", JSON.stringify(slowQuery.body));
	assert.ok(timeoutElapsed < 3000, `slow query took ${timeoutElapsed} ms`);

	// Query can be replaced without leaking the old stream or subscription.
	const replaced = await postQuery(queryRoute, sessionA.sessionId, "select id, points from scores order by id");
	assert.equal(replaced.status, 200, JSON.stringify(replaced.body));
	const oldStreamLookup = await openStream(streamRoute, initialQuery.body.streamId, new AbortController().signal);
	assert.equal(oldStreamLookup.status, 404, "old stream must be closed after replacement");
	const oldBody = await oldStreamLookup.json();
	assert.equal(oldBody.code, "STREAM_NOT_FOUND");

	// Result limit: insert enough rows into A's sandbox, then a plain SELECT exceeds 200 rows.
	await sql.unsafe(
		`insert into "${schemaA}".scores (id, player_id, level, points)
		 select g, ((g - 1) % 3) + 1, 1, 100 from generate_series(100, 349) g`
	);
	const tooLarge = await postQuery(
		queryRoute,
		sessionA.sessionId,
		"select id, player_id, level, points from scores order by id"
	);
	assert.equal(tooLarge.status, 413, JSON.stringify(tooLarge.body));
	assert.equal(tooLarge.body.code, "RESULT_TOO_LARGE");
	assert.match(tooLarge.body.explanation, /200/);

	// Subscription cleanup on disconnect + second lookup rejection.
	const cleanupQuery = await postQuery(
		queryRoute,
		sessionB.sessionId,
		"select id, points from scores order by id"
	);
	assert.equal(cleanupQuery.status, 200, JSON.stringify(cleanupQuery.body));
	const controllerB = new AbortController();
	const cleanupStream = await openStream(streamRoute, cleanupQuery.body.streamId, controllerB.signal);
	const cleanupEvents = events(cleanupStream);
	const cleanupSnapshot = (await cleanupEvents.next()).value;
	assert.equal(cleanupSnapshot.type, "snapshot");
	let subscriptions = "";
	for (let attempt = 0; attempt < 20; attempt += 1) {
		subscriptions = (await sql.unsafe("select kyber.server()::json->>'subscriptions' as n"))[0].n;
		if (Number(subscriptions) > 0) {
			break;
		}
		await sleep(50);
	}
	assert.ok(Number(subscriptions) > 0, "stream should hold a Kyber subscription");
	controllerB.abort();
	await cleanupEvents.return().catch(() => {});
	let drained = false;
	for (let attempt = 0; attempt < 60; attempt += 1) {
		const current = (await sql.unsafe("select kyber.server()::json->>'subscriptions' as n"))[0].n;
		if (Number(current) === 0) {
			drained = true;
			break;
		}
		await sleep(100);
	}
	assert.equal(drained, true, "disconnect must release the Kyber subscription");
	const stale = await openStream(streamRoute, cleanupQuery.body.streamId, new AbortController().signal);
	assert.equal(stale.status, 404);

	// DELETE removes disposable schema and role, and is idempotent.
	const deletedA = await deleteSession(sessionDeleteRoute, sessionA.sessionId);
	const deletedB = await deleteSession(sessionDeleteRoute, sessionB.sessionId);
	assert.equal(deletedA.status, 200);
	assert.equal(deletedA.body.closed, true);
	assert.equal(deletedB.status, 200);
	const deletedAgain = await deleteSession(sessionDeleteRoute, sessionA.sessionId);
	assert.equal(deletedAgain.status, 200);
	assert.equal(deletedAgain.body.existed, false);
	const [schemas] = await sql.unsafe(
		"select count(*)::int as n from pg_namespace where nspname in ($1, $2)",
		[schemaA, schemaB]
	);
	assert.equal(schemas.n, 0);
	const roles = await admin.unsafe(
		"select rolname from pg_roles where rolname in ($1, $2)",
		[roleA, roleB]
	);
	assert.equal(roles.length, 0, "session roles must be dropped");

	console.log("arcade: sandbox roles, SELECT/refusals, time/row limits, tenant separation and cleanup ok");
} finally {
	await closeSql?.().catch(() => {});
	await admin.unsafe(`drop database if exists "${dbName}" with (force)`).catch(() => {});
	await admin.end({ timeout: 5 }).catch(() => {});
}
