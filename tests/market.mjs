import assert from "node:assert/strict";
import { postgres } from "kybersql";

const BASE = "postgres://postgres:local-demo@127.0.0.1:55485";
const dbName = `kyber_toys_market_${process.pid}_${Date.now()}`;
const admin = postgres(`${BASE}/postgres`, { idle_timeout: 5, onnotice: () => {} });

let sql;
let closeSql;
let market;
let route;

async function initSchema(seed) {
	await sql.unsafe("drop schema if exists toys_pregao cascade");
	await sql.unsafe("create schema toys_pregao");
	for (const statement of market.createStatements) {
		await sql.unsafe(statement);
	}
	if (seed) {
		for (const statement of market.seedStatements) {
			await sql.unsafe(statement);
		}
	}
}

async function getState() {
	const response = await route.GET();
	assert.equal(response.status, 200);
	return response.json();
}

async function postBody(raw) {
	const request = new Request("http://local/api/pregao/orders", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: raw
	});
	const response = await route.POST({ request });
	return { status: response.status, body: await response.json() };
}

function postJson(value) {
	return postBody(JSON.stringify(value));
}

function sum(accounts, field) {
	return accounts.reduce((total, account) => total + account[field], 0);
}

function assertBalances(state, previous) {
	assert.equal(sum(state.accounts, "cash"), 240000);
	assert.equal(sum(state.accounts, "shares"), 120);

	const balances = new Map(
		previous.accounts.map((a) => [a.trader, { cash: a.cash, shares: a.shares }])
	);
	for (const trade of state.trades.slice(previous.trades.length)) {
		const buyer = balances.get(trade.buyer);
		const seller = balances.get(trade.seller);
		assert.ok(buyer && seller);
		const notional = trade.price * trade.quantity;
		buyer.cash -= notional;
		buyer.shares += trade.quantity;
		seller.cash += notional;
		seller.shares -= trade.quantity;
	}
	for (const account of state.accounts) {
		const expected = balances.get(account.trader);
		assert.equal(account.cash, expected.cash, `${account.trader} cash`);
		assert.equal(account.shares, expected.shares, `${account.trader} shares`);
		const reservedCash = state.orders
			.filter((o) => o.trader === account.trader && o.side === "buy")
			.reduce((total, o) => total + o.price * o.remaining, 0);
		const reservedShares = state.orders
			.filter((o) => o.trader === account.trader && o.side === "sell")
			.reduce((total, o) => total + o.remaining, 0);
		assert.equal(account.available_cash, account.cash - reservedCash);
		assert.equal(account.available_shares, account.shares - reservedShares);
		assert.ok(account.available_cash >= 0);
		assert.ok(account.available_shares >= 0);
	}
}

try {
	await admin.unsafe(`create database "${dbName}"`);
	process.env.DATABASE_URL = `${BASE}/${dbName}`;
	const db = await import("../apps/web/src/lib/server/db.ts");
	({ closeSql } = db);
	sql = db.getSql();
	market = await import("../apps/web/src/lib/server/market.ts");
	route = await import("../apps/web/src/routes/api/pregao/orders/+server.ts");

	await initSchema(true);
	const seeded = await getState();
	assert.deepEqual(seeded.accounts, [
		{ trader: "ada", cash: 99800, shares: 52, available_cash: 99000, available_shares: 52 },
		{ trader: "lin", cash: 79486, shares: 35, available_cash: 78986, available_shares: 31 },
		{ trader: "grace", cash: 60714, shares: 33, available_cash: 59922, available_shares: 33 }
	]);
	assert.deepEqual(seeded.orders, [
		{ id: 1, trader: "ada", side: "buy", price: 100, remaining: 8 },
		{ id: 2, trader: "lin", side: "buy", price: 100, remaining: 5 },
		{ id: 3, trader: "grace", side: "buy", price: 99, remaining: 8 },
		{ id: 4, trader: "lin", side: "sell", price: 101, remaining: 4 }
	]);
	assert.deepEqual(seeded.trades, [
		{ id: 1, buyer: "ada", seller: "lin", price: 100, quantity: 2 },
		{ id: 2, buyer: "lin", seller: "grace", price: 102, quantity: 7 }
	]);
	assert.equal(seeded.candles.length, 60);
	assert.equal(seeded.candles[0].minute, 540);
	assert.equal(seeded.candles.at(-1).minute, 599);
	assert.equal(seeded.candles.at(-1).close, 100);
	assertBalances(seeded, seeded);

	const invalidBodies = [
		"{",
		"null",
		"[]",
		JSON.stringify({ trader: "bob", side: "buy", price: 100, quantity: 1 }),
		JSON.stringify({ trader: "ada", side: "hold", price: 100, quantity: 1 }),
		JSON.stringify({ trader: "ada", side: "buy", price: 0, quantity: 1 }),
		JSON.stringify({ trader: "ada", side: "buy", price: -1, quantity: 1 }),
		JSON.stringify({ trader: "ada", side: "buy", price: 1.5, quantity: 1 }),
		JSON.stringify({ trader: "ada", side: "buy", price: "100", quantity: 1 }),
		JSON.stringify({ trader: "ada", side: "buy", price: 100, quantity: 0 }),
		JSON.stringify({ trader: "ada", side: "buy", price: 100, quantity: -2 }),
		JSON.stringify({ trader: "ada", side: "buy", price: 100, quantity: 1.25 }),
		JSON.stringify({ trader: "ada", side: "buy", price: 100 })
	];
	for (const raw of invalidBodies) {
		const result = await postBody(raw);
		assert.equal(result.status, 400, raw);
		assert.equal(typeof result.body.error, "string");
	}
	assert.deepEqual(await getState(), seeded);

	// Partial fill at the resting order's price.
	const partial = await postJson({ trader: "grace", side: "buy", price: 102, quantity: 6 });
	assert.equal(partial.status, 201);
	assert.deepEqual(partial.body, { id: 7, filled: 4 });
	let state = await getState();
	assert.ok(!state.orders.some((o) => o.id === 4));
	assert.deepEqual(
		state.orders.find((o) => o.id === 7),
		{ id: 7, trader: "grace", side: "buy", price: 102, remaining: 2 }
	);
	assert.deepEqual(state.trades.at(-1), {
		id: 3,
		buyer: "grace",
		seller: "lin",
		price: 101,
		quantity: 4
	});
	const beforeBar = seeded.candles.at(-1);
	const afterBar = state.candles.at(-1);
	assert.equal(afterBar.close, 101);
	assert.equal(afterBar.volume, beforeBar.volume + 4);
	assert.ok(afterBar.high >= 101 && afterBar.low <= 101);
	assert.deepEqual(state.candles.slice(0, -1), seeded.candles.slice(0, -1));
	assertBalances(state, seeded);

	// Price-time priority, maker price and partial fills across two resting orders.
	const sellADA = await postJson({ trader: "ada", side: "sell", price: 105, quantity: 3 });
	const sellLIN = await postJson({ trader: "lin", side: "sell", price: 105, quantity: 2 });
	assert.deepEqual(sellADA.body, { id: 8, filled: 0 });
	assert.deepEqual(sellLIN.body, { id: 9, filled: 0 });
	let before = await getState();
	const sweep = await postJson({ trader: "grace", side: "buy", price: 106, quantity: 4 });
	assert.equal(sweep.status, 201);
	assert.deepEqual(sweep.body, { id: 10, filled: 4 });
	state = await getState();
	assert.deepEqual(state.trades.slice(-2), [
		{ id: 4, buyer: "grace", seller: "ada", price: 105, quantity: 3 },
		{ id: 5, buyer: "grace", seller: "lin", price: 105, quantity: 1 }
	]);
	assert.deepEqual(
		state.orders.find((o) => o.id === 9),
		{ id: 9, trader: "lin", side: "sell", price: 105, remaining: 1 }
	);
	assertBalances(state, before);

	// Better price wins over older order at a worse price.
	const sellCheap = await postJson({ trader: "grace", side: "sell", price: 104, quantity: 1 });
	assert.deepEqual(sellCheap.body, { id: 11, filled: 0 });
	before = await getState();
	const best = await postJson({ trader: "ada", side: "buy", price: 106, quantity: 1 });
	assert.deepEqual(best.body, { id: 12, filled: 1 });
	state = await getState();
	assert.deepEqual(state.trades.at(-1), {
		id: 6,
		buyer: "ada",
		seller: "grace",
		price: 104,
		quantity: 1
	});
	assert.ok(state.orders.some((o) => o.id === 9 && o.remaining === 1));
	assertBalances(state, before);

	// Self-trade prevention: a trader's own resting buy is not filled by their sell.
	await initSchema(true);
	await sql.unsafe("delete from toys_pregao.trades");
	await sql.unsafe("delete from toys_pregao.orders where trader <> 'ada'");
	before = await getState();
	const self = await postJson({ trader: "ada", side: "sell", price: 100, quantity: 1 });
	assert.equal(self.status, 201);
	assert.equal(self.body.filled, 0);
	state = await getState();
	assert.equal(state.trades.length, 0);
	assert.deepEqual(
		state.orders.find((o) => o.id === 1),
		{ id: 1, trader: "ada", side: "buy", price: 100, remaining: 8 }
	);
	assert.equal(state.accounts.find((a) => a.trader === "ada").shares, 52);
	assert.equal(before.orders.find((o) => o.id === 1).remaining, 8);

	// Reservations block spending cash and shares already committed to open orders.
	await initSchema(true);
	before = await getState();
	const tooMuchCash = await postJson({ trader: "ada", side: "buy", price: 100, quantity: 991 });
	assert.equal(tooMuchCash.status, 422);
	assert.equal(typeof tooMuchCash.body.error, "string");
	const tooManyShares = await postJson({ trader: "lin", side: "sell", price: 200, quantity: 32 });
	assert.equal(tooManyShares.status, 422);
	assert.deepEqual(await getState(), before);
	const reserveCash = await postJson({ trader: "ada", side: "buy", price: 50, quantity: 100 });
	assert.deepEqual(reserveCash.body, { id: 7, filled: 0 });
	const secondCash = await postJson({ trader: "ada", side: "buy", price: 100, quantity: 941 });
	assert.equal(secondCash.status, 422);
	const reserveShares = await postJson({ trader: "lin", side: "sell", price: 200, quantity: 31 });
	assert.deepEqual(reserveShares.body, { id: 8, filled: 0 });
	const secondShares = await postJson({ trader: "lin", side: "sell", price: 200, quantity: 1 });
	assert.equal(secondShares.status, 422);
	state = await getState();
	assertBalances(state, before);

	// Real transaction rollback after order and balance writes.
	await initSchema(true);
	before = await getState();
	await sql.unsafe(
		"create function toys_pregao.force_fail() returns trigger language plpgsql as $$ begin raise exception 'forced failure'; end $$"
	);
	await sql.unsafe(
		"create trigger force_fail before insert on toys_pregao.trades for each row execute function toys_pregao.force_fail()"
	);
	const failed = await postJson({ trader: "grace", side: "buy", price: 102, quantity: 1 });
	assert.equal(failed.status, 503);
	assert.equal(failed.body.error, "Market unavailable");
	assert.deepEqual(await getState(), before);
	await sql.unsafe("drop trigger force_fail on toys_pregao.trades");
	await sql.unsafe("drop function toys_pregao.force_fail()");
	const retried = await postJson({ trader: "grace", side: "buy", price: 102, quantity: 1 });
	assert.equal(retried.status, 201);
	assert.equal(retried.body.filled, 1);

	// Concurrent spends serialize: only one of two identical orders can reserve the balance.
	await initSchema(true);
	before = await getState();
	const concurrent = await Promise.all([
		postJson({ trader: "ada", side: "buy", price: 100, quantity: 990 }),
		postJson({ trader: "ada", side: "buy", price: 100, quantity: 990 })
	]);
	assert.deepEqual(concurrent.map((r) => r.status).sort(), [201, 422]);
	state = await getState();
	assert.equal(state.orders.filter((o) => o.id >= 7).length, 1);
	const ada = state.accounts.find((a) => a.trader === "ada");
	assert.equal(ada.cash, 99800);
	assert.equal(ada.available_cash, 0);
	assertBalances(state, before);

	console.log("market: matching, priority, reservations, conservation, rollback, concurrency ok");
} finally {
	await closeSql?.().catch(() => {});
	await admin.unsafe(`drop database if exists "${dbName}" with (force)`).catch(() => {});
	await admin.end({ timeout: 5 }).catch(() => {});
}
