import type { Sql, TransactionSql } from "kybersql";

export const TOWN_START_TICK = 12;
export const TOWN_SEED = 7;
export const MAX_STEP_TICKS = 10;
export const MAX_REPLAY_TICKS = 1000;

export type TownRole = "forager" | "builder" | "trader";
export type TownEventKind = "job" | "trade";

export interface TownResident {
	id: number;
	name: string;
	role: TownRole;
	food: number;
	coins: number;
}

export interface TownTrade {
	id: number;
	tick: number;
	sellerId: number;
	buyerId: number;
	item: string;
	quantity: number;
	price: number;
}

export interface TownEvent {
	id: number;
	tick: number;
	kind: TownEventKind;
	residentId: number;
	buyerId: number | null;
	item: string | null;
	quantity: number | null;
	price: number | null;
	foodDelta: number;
	coinsDelta: number;
}

export interface TownState {
	tick: number;
	residents: TownResident[];
	trades: TownTrade[];
	events: TownEvent[];
	nextTradeId: number;
	nextEventId: number;
}

export interface TownFeedEvent {
	id: number;
	tick: number;
	kind: TownEventKind;
	residentId: number;
	resident: string;
	residentRole: TownRole;
	buyerId: number | null;
	buyer: string | null;
	item: string | null;
	quantity: number | null;
	price: number | null;
	foodDelta: number;
	coinsDelta: number;
}

export interface ReplayBalance {
	id: number;
	name: string;
	food: number;
	coins: number;
}

export interface ReplayResult {
	seed: number;
	ticks: number;
	matches: boolean;
	expected: ReplayBalance[];
	actual: ReplayBalance[];
}

export class TownError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.name = "TownError";
		this.status = status;
	}
}

export const INITIAL_RESIDENTS: readonly TownResident[] = [
	{ id: 1, name: "Amber", role: "forager", food: 18, coins: 28 },
	{ id: 2, name: "Bark", role: "builder", food: 9, coins: 34 },
	{ id: 3, name: "Cinder", role: "trader", food: 24, coins: 22 }
];

export const INITIAL_TRADES: readonly TownTrade[] = [
	{ id: 1, tick: 10, sellerId: 1, buyerId: 2, item: "seeds", quantity: 4, price: 6 },
	{ id: 2, tick: 11, sellerId: 2, buyerId: 3, item: "sap", quantity: 2, price: 5 },
	{ id: 3, tick: 12, sellerId: 3, buyerId: 1, item: "berries", quantity: 3, price: 9 }
];

export const INITIAL_EVENTS: readonly TownEvent[] = INITIAL_TRADES.map((trade) => ({
	id: trade.id,
	tick: trade.tick,
	kind: "trade",
	residentId: trade.sellerId,
	buyerId: trade.buyerId,
	item: trade.item,
	quantity: trade.quantity,
	price: trade.price,
	foodDelta: -trade.quantity,
	coinsDelta: trade.quantity * trade.price
}));

function itemFor(role: TownRole): string {
	if (role === "forager") {
		return "seeds";
	}
	if (role === "builder") {
		return "sap";
	}
	return "berries";
}

function mix(seed: number, tick: number, salt: number): number {
	let value =
		(Math.imul(seed >>> 0, 0x9e3779b1) ^ Math.imul(tick >>> 0, 0x85ebca6b) ^ salt) >>> 0;
	value ^= value >>> 16;
	value = Math.imul(value, 0x7feb352d) >>> 0;
	value ^= value >>> 15;
	value = Math.imul(value, 0x846ca68b) >>> 0;
	value ^= value >>> 16;
	return value >>> 0;
}

function initialState(): TownState {
	return {
		tick: TOWN_START_TICK,
		residents: INITIAL_RESIDENTS.map((resident) => ({ ...resident })),
		trades: INITIAL_TRADES.map((trade) => ({ ...trade })),
		events: INITIAL_EVENTS.map((event) => ({ ...event })),
		nextTradeId: INITIAL_TRADES.length + 1,
		nextEventId: INITIAL_EVENTS.length + 1
	};
}

/**
 * Advance exactly one persisted tick. All choices depend only on the seed,
 * the tick number and the current balances; no wall clock or randomness.
 */
export function advanceTown(state: TownState, seed: number): void {
	const tick = state.tick + 1;
	const residentCount = state.residents.length;
	if (residentCount === 0) {
		state.tick = tick;
		return;
	}

	const workerIndex = mix(seed, tick, 1) % residentCount;
	const worker = state.residents[workerIndex];
	let item: string;
	let quantity = 1;
	let foodDelta = 0;
	let coinsDelta = 0;
	if (worker.role === "forager") {
		quantity = 2 + (mix(seed, tick, 2) % 3);
		item = itemFor(worker.role);
		foodDelta = quantity;
		worker.food += quantity;
	} else if (worker.role === "builder") {
		item = "labor";
		coinsDelta = 3 + (mix(seed, tick, 3) % 3);
		worker.coins += coinsDelta;
	} else {
		item = "market";
		coinsDelta = 1 + (mix(seed, tick, 4) % 3);
		worker.coins += coinsDelta;
	}
	state.events.push({
		id: state.nextEventId++,
		tick,
		kind: "job",
		residentId: worker.id,
		buyerId: null,
		item,
		quantity,
		price: null,
		foodDelta,
		coinsDelta
	});

	const sellerIndex = mix(seed, tick, 11) % residentCount;
	const buyerIndex =
		(sellerIndex + 1 + (mix(seed, tick, 12) % Math.max(1, residentCount - 1))) % residentCount;
	if (buyerIndex !== sellerIndex) {
		const seller = state.residents[sellerIndex];
		const buyer = state.residents[buyerIndex];
		const price = 4 + (mix(seed, tick, 13) % 6);
		const desired = 1 + (mix(seed, tick, 14) % 3);
		const affordable = Math.floor(buyer.coins / price);
		const tradeQuantity = Math.min(desired, seller.food, affordable);
		if (tradeQuantity > 0) {
			const total = tradeQuantity * price;
			seller.food -= tradeQuantity;
			seller.coins += total;
			buyer.food += tradeQuantity;
			buyer.coins -= total;
			const tradeItem = itemFor(seller.role);
			state.trades.push({
				id: state.nextTradeId++,
				tick,
				sellerId: seller.id,
				buyerId: buyer.id,
				item: tradeItem,
				quantity: tradeQuantity,
				price
			});
			state.events.push({
				id: state.nextEventId++,
				tick,
				kind: "trade",
				residentId: seller.id,
				buyerId: buyer.id,
				item: tradeItem,
				quantity: tradeQuantity,
				price,
				foodDelta: -tradeQuantity,
				coinsDelta: total
			});
		}
	}

	state.tick = tick;
}

export function simulateTown(seed: number, ticks: number): TownState {
	if (!Number.isSafeInteger(seed) || seed < 0 || seed > 2_147_483_647) {
		throw new TownError(400, "seed must be an integer between 0 and 2147483647");
	}
	if (!Number.isSafeInteger(ticks) || ticks < 0 || ticks > MAX_REPLAY_TICKS) {
		throw new TownError(400, `ticks must be an integer between 0 and ${MAX_REPLAY_TICKS}`);
	}
	const state = initialState();
	for (let step = 0; step < ticks; step += 1) {
		advanceTown(state, seed);
	}
	return state;
}

function quote(value: string): string {
	return `'${value.replaceAll("'", "''")}'`;
}

function nullable(value: string | number | null): string {
	return value === null ? "null" : typeof value === "number" ? String(value) : quote(value);
}

const residentValues = INITIAL_RESIDENTS.map(
	(resident) =>
		`(${resident.id}, ${quote(resident.name)}, ${quote(resident.role)}, ${resident.food}, ${resident.coins})`
).join(", ");

const tradeValues = INITIAL_TRADES.map(
	(trade) =>
		`(${trade.id}, ${trade.tick}, ${trade.sellerId}, ${trade.buyerId}, ${quote(trade.item)}, ${trade.quantity}, ${trade.price})`
).join(", ");

const eventValues = INITIAL_EVENTS.map(
	(event) =>
		`(${event.id}, ${event.tick}, ${quote(event.kind)}, ${event.residentId}, ${nullable(event.buyerId)}, ${nullable(event.item)}, ${nullable(event.quantity)}, ${nullable(event.price)}, ${event.foodDelta}, ${event.coinsDelta})`
).join(", ");

export const formigueiroCreateStatements = [
	`create table toys_formigueiro.world (
		id integer primary key check (id = 1),
		tick integer not null check (tick >= 0),
		seed integer not null check (seed >= 0)
	)`,
	`create table toys_formigueiro.residents (
		id integer primary key,
		name text not null,
		role text not null check (role in ('forager', 'builder', 'trader')),
		food integer not null check (food >= 0),
		coins integer not null check (coins >= 0)
	)`,
	`create table toys_formigueiro.trades (
		id integer primary key,
		tick integer not null check (tick >= 0),
		resident_id integer not null references toys_formigueiro.residents(id) on delete cascade,
		buyer_id integer not null references toys_formigueiro.residents(id) on delete cascade,
		item text not null,
		quantity integer not null check (quantity > 0),
		price integer not null check (price > 0),
		check (resident_id <> buyer_id)
	)`,
	`create table toys_formigueiro.events (
		id integer primary key,
		tick integer not null check (tick >= 0),
		kind text not null check (kind in ('job', 'trade')),
		resident_id integer not null references toys_formigueiro.residents(id) on delete cascade,
		buyer_id integer references toys_formigueiro.residents(id) on delete cascade,
		item text,
		quantity integer,
		price integer,
		food_delta integer not null default 0,
		coins_delta integer not null default 0
	)`,
	`create index formigueiro_events_tick_idx on toys_formigueiro.events (tick, id)`,
	`create index formigueiro_trades_tick_idx on toys_formigueiro.trades (tick, id)`
] as const;

export const formigueiroSeedStatements = [
	`insert into toys_formigueiro.world (id, tick, seed) values (1, ${TOWN_START_TICK}, ${TOWN_SEED})`,
	`insert into toys_formigueiro.residents (id, name, role, food, coins) values ${residentValues}`,
	`insert into toys_formigueiro.trades (id, tick, resident_id, buyer_id, item, quantity, price) values ${tradeValues}`,
	`insert into toys_formigueiro.events (id, tick, kind, resident_id, buyer_id, item, quantity, price, food_delta, coins_delta) values ${eventValues}`
] as const;

type Queryable = Sql | TransactionSql;

async function loadTownState(db: Queryable, tick: number, seed: number): Promise<TownState> {
	const residents = await db<TownResident[]>`
		select id, name, role, food, coins
		from toys_formigueiro.residents
		order by id
	`;
	const trades = await db<TownTrade[]>`
		select id, tick, resident_id as "sellerId", buyer_id as "buyerId", item, quantity, price
		from toys_formigueiro.trades
		order by id
	`;
	const events = await db<TownEvent[]>`
		select id, tick, kind, resident_id as "residentId", buyer_id as "buyerId",
			item, quantity, price, food_delta as "foodDelta", coins_delta as "coinsDelta"
		from toys_formigueiro.events
		order by id
	`;
	return {
		tick,
		residents: residents.map((resident) => ({ ...resident })),
		trades: trades.map((trade) => ({ ...trade })),
		events: events.map((event) => ({ ...event })),
		nextTradeId: trades.reduce((max, trade) => Math.max(max, trade.id), 0) + 1,
		nextEventId: events.reduce((max, event) => Math.max(max, event.id), 0) + 1
	};
}

export function parseStep(raw: unknown): number {
	if (raw === undefined || raw === null) {
		return 1;
	}
	if (typeof raw !== "object" || Array.isArray(raw)) {
		throw new TownError(400, "Body must be a JSON object");
	}
	const value = (raw as { ticks?: unknown }).ticks ?? 1;
	if (
		typeof value !== "number" ||
		!Number.isSafeInteger(value) ||
		value < 1 ||
		value > MAX_STEP_TICKS
	) {
		throw new TownError(400, `ticks must be an integer between 1 and ${MAX_STEP_TICKS}`);
	}
	return value;
}

export async function advanceTownDb(
	sql: Sql,
	ticks: number
): Promise<{ tick: number; applied: number }> {
	if (!Number.isSafeInteger(ticks) || ticks < 1 || ticks > MAX_STEP_TICKS) {
		throw new TownError(400, `ticks must be an integer between 1 and ${MAX_STEP_TICKS}`);
	}
	return sql.begin(async (tx) => {
		await tx`select pg_advisory_xact_lock(hashtext('toys_formigueiro.engine'))`;
		const [world] = await tx<{ tick: number; seed: number }[]>`
			select tick, seed from toys_formigueiro.world where id = 1 for update
		`;
		if (!world) {
			throw new TownError(409, "Seed Formigueiro first");
		}
		const state = await loadTownState(tx, world.tick, world.seed);
		const tradeStart = state.trades.length;
		const eventStart = state.events.length;
		for (let step = 0; step < ticks; step += 1) {
			advanceTown(state, world.seed);
		}
		for (const resident of state.residents) {
			await tx`
				update toys_formigueiro.residents
				set food = ${resident.food}, coins = ${resident.coins}
				where id = ${resident.id}
			`;
		}
		for (const trade of state.trades.slice(tradeStart)) {
			await tx`
				insert into toys_formigueiro.trades
					(id, tick, resident_id, buyer_id, item, quantity, price)
				values
					(${trade.id}, ${trade.tick}, ${trade.sellerId}, ${trade.buyerId}, ${trade.item}, ${trade.quantity}, ${trade.price})
			`;
		}
		for (const event of state.events.slice(eventStart)) {
			await tx`
				insert into toys_formigueiro.events
					(id, tick, kind, resident_id, buyer_id, item, quantity, price, food_delta, coins_delta)
				values
					(${event.id}, ${event.tick}, ${event.kind}, ${event.residentId}, ${event.buyerId}, ${event.item}, ${event.quantity}, ${event.price}, ${event.foodDelta}, ${event.coinsDelta})
			`;
		}
		await tx`update toys_formigueiro.world set tick = ${state.tick} where id = 1`;
		return { tick: state.tick, applied: ticks };
	});
}

export async function getFeed(sql: Sql, after = 0): Promise<TownFeedEvent[]> {
	return sql<TownFeedEvent[]>`
		select e.id, e.tick, e.kind,
			e.resident_id as "residentId", r.name as resident, r.role as "residentRole",
			e.buyer_id as "buyerId", b.name as buyer,
			e.item, e.quantity, e.price,
			e.food_delta as "foodDelta", e.coins_delta as "coinsDelta"
		from toys_formigueiro.events e
		join toys_formigueiro.residents r on r.id = e.resident_id
		left join toys_formigueiro.residents b on b.id = e.buyer_id
		where e.id > ${after}
		order by e.id desc
		limit 80
	`;
}

export async function verifyReplay(sql: Sql): Promise<ReplayResult> {
	return sql.begin(async (tx) => {
		await tx.unsafe("set transaction isolation level repeatable read read only");
		const [world] = await tx<{ tick: number; seed: number }[]>`
			select tick, seed from toys_formigueiro.world where id = 1
		`;
		if (!world) {
			throw new TownError(409, "Seed Formigueiro first");
		}
		const residents = await tx<TownResident[]>`
			select id, name, role, food, coins from toys_formigueiro.residents order by id
		`;
		const ticks = world.tick - TOWN_START_TICK;
		if (ticks < 0 || ticks > MAX_REPLAY_TICKS) {
			throw new TownError(
				422,
				`Replay supports 0 to ${MAX_REPLAY_TICKS} ticks since seed tick ${TOWN_START_TICK}`
			);
		}
		const expectedState = simulateTown(world.seed, ticks);
		const expected: ReplayBalance[] = expectedState.residents.map(({ id, name, food, coins }) => ({
			id,
			name,
			food,
			coins
		}));
		const actual: ReplayBalance[] = residents.map(({ id, name, food, coins }) => ({
			id,
			name,
			food,
			coins
		}));
		const matches =
			expected.length === actual.length &&
			expected.every(
				(item, index) =>
					item.id === actual[index].id &&
					item.food === actual[index].food &&
					item.coins === actual[index].coins
			);
		return { seed: world.seed, ticks, matches, expected, actual };
	});
}
