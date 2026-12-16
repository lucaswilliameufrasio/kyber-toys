import type { Sql } from "kybersql";

export const TRADERS = ["ada", "lin", "grace"] as const;
export type Trader = (typeof TRADERS)[number];
export type Side = "buy" | "sell";

export interface MarketAccount {
	trader: Trader;
	cash: number;
	shares: number;
	available_cash: number;
	available_shares: number;
}

export interface MarketOrder {
	id: number;
	trader: Trader;
	side: Side;
	price: number;
	remaining: number;
}

export interface MarketTrade {
	id: number;
	buyer: Trader;
	seller: Trader;
	price: number;
	quantity: number;
}

export interface MarketCandle {
	minute: number;
	open: number;
	high: number;
	low: number;
	close: number;
	volume: number;
}

export interface MarketState {
	accounts: MarketAccount[];
	orders: MarketOrder[];
	trades: MarketTrade[];
	candles: MarketCandle[];
}

export interface PlaceOrderResult {
	id: number;
	filled: number;
}

export class MarketError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.name = "MarketError";
		this.status = status;
	}
}

export const createStatements = [
	`create table toys_pregao.accounts (
		trader text primary key check (trader in ('ada', 'lin', 'grace')),
		cash integer not null check (cash >= 0),
		shares integer not null check (shares >= 0)
	)`,
	`create table toys_pregao.orders (
		id integer primary key,
		side text not null check (side in ('buy', 'sell')),
		price integer not null check (price > 0),
		quantity integer not null check (quantity > 0),
		filled integer not null default 0 check (filled >= 0 and filled <= quantity),
		status text not null check (status in ('open', 'filled', 'cancelled')),
		trader text not null references toys_pregao.accounts(trader)
	)`,
	`create index orders_book_idx on toys_pregao.orders (side, price, id)
		where status = 'open'`,
	`create table toys_pregao.trades (
		id integer primary key,
		buyer text not null references toys_pregao.accounts(trader),
		seller text not null references toys_pregao.accounts(trader),
		price integer not null check (price > 0),
		quantity integer not null check (quantity > 0),
		buy_order_id integer references toys_pregao.orders(id),
		sell_order_id integer references toys_pregao.orders(id),
		check (buyer <> seller)
	)`,
	`create table toys_pregao.candles (
		minute integer primary key,
		open integer not null check (open > 0),
		high integer not null check (high >= open),
		low integer not null check (low > 0 and low <= open),
		"close" integer not null check ("close" > 0),
		volume integer not null check (volume >= 0),
		check (high >= "close" and low <= "close")
	)`
] as const;

function buildSeedCandles(): string {
	let state = 0x5eed1234;
	const random = () => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return state / 0x1_0000_0000;
	};
	const rows: string[] = [];
	let previous = 96;
	for (let index = 0; index < 60; index += 1) {
		let close = Math.min(103, Math.max(94, previous + Math.round((random() - 0.47) * 5)));
		if (index === 59) {
			close = 100;
		}
		const open = previous;
		const high = Math.max(open, close) + Math.floor(random() * 2) + 1;
		const low = Math.min(open, close) - Math.floor(random() * 2) - 1;
		const volume = 20 + Math.floor(random() * 65);
		rows.push(`(${540 + index}, ${open}, ${high}, ${low}, ${close}, ${volume})`);
		previous = close;
	}
	return `insert into toys_pregao.candles (minute, open, high, low, "close", volume) values ${rows.join(", ")}`;
}

const seedCandleStatement = buildSeedCandles();

export const seedStatements = [
	`insert into toys_pregao.accounts (trader, cash, shares) values
		('ada', 99800, 52),
		('lin', 79486, 35),
		('grace', 60714, 33)`,
	`insert into toys_pregao.orders (id, side, price, quantity, filled, status, trader) values
		(1, 'buy', 100, 10, 2, 'open', 'ada'),
		(2, 'buy', 100, 5, 0, 'open', 'lin'),
		(3, 'buy', 99, 8, 0, 'open', 'grace'),
		(4, 'sell', 101, 4, 0, 'open', 'lin'),
		(5, 'sell', 102, 7, 7, 'filled', 'grace'),
		(6, 'sell', 103, 3, 0, 'cancelled', 'ada')`,
	`insert into toys_pregao.trades
		(id, buyer, seller, price, quantity, buy_order_id, sell_order_id) values
		(1, 'ada', 'lin', 100, 2, 1, null),
		(2, 'lin', 'grace', 102, 7, null, 5)`,
	seedCandleStatement
] as const;

const MAX_VALUE = 2_000_000_000;

function parseOrder(raw: unknown): { trader: Trader; side: Side; price: number; quantity: number } {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		throw new MarketError(400, "Body must be a JSON object");
	}
	const body = raw as Record<string, unknown>;
	const { trader, side, price, quantity } = body;

	if (typeof trader !== "string" || !(TRADERS as readonly string[]).includes(trader)) {
		throw new MarketError(400, `trader must be one of ${TRADERS.join(", ")}`);
	}
	if (side !== "buy" && side !== "sell") {
		throw new MarketError(400, "side must be buy or sell");
	}
	if (
		typeof price !== "number" ||
		!Number.isSafeInteger(price) ||
		price <= 0 ||
		price > MAX_VALUE
	) {
		throw new MarketError(400, "price must be a positive integer");
	}
	if (
		typeof quantity !== "number" ||
		!Number.isSafeInteger(quantity) ||
		quantity <= 0 ||
		quantity > MAX_VALUE
	) {
		throw new MarketError(400, "quantity must be a positive integer");
	}
	if (!Number.isSafeInteger(price * quantity)) {
		throw new MarketError(400, "price * quantity is too large");
	}

	return { trader: trader as Trader, side, price, quantity };
}

export async function getMarket(sql: Sql): Promise<MarketState> {
	return sql.begin(async (tx) => {
		await tx.unsafe("set transaction isolation level repeatable read read only");
		const accounts = await tx<MarketAccount[]>`
			select a.trader,
				a.cash,
				a.shares,
				(a.cash - coalesce(sum(case when o.side = 'buy' then o.price * (o.quantity - o.filled) end), 0))::int as available_cash,
				(a.shares - coalesce(sum(case when o.side = 'sell' then o.quantity - o.filled end), 0))::int as available_shares
			from toys_pregao.accounts a
			left join toys_pregao.orders o
				on o.trader = a.trader and o.status = 'open' and o.quantity > o.filled
			group by a.trader, a.cash, a.shares
			order by case a.trader when 'ada' then 0 when 'lin' then 1 when 'grace' then 2 else 3 end
		`;
		const orders = await tx<MarketOrder[]>`
			select id, trader, side, price, (quantity - filled)::int as remaining
			from toys_pregao.orders
			where status = 'open' and quantity > filled
			order by id
		`;
		const trades = await tx<MarketTrade[]>`
			select id, buyer, seller, price, quantity
			from toys_pregao.trades
			order by id
		`;
		const candles = await tx<MarketCandle[]>`
			select minute, open, high, low, "close", volume
			from toys_pregao.candles
			order by minute
		`;
		return { accounts, orders, trades, candles };
	});
}

interface Candidate {
	id: number;
	trader: Trader;
	price: number;
	remaining: number;
}

export async function placeOrder(sql: Sql, raw: unknown): Promise<PlaceOrderResult> {
	const input = parseOrder(raw);

	return sql.begin(async (tx) => {
		await tx`select pg_advisory_xact_lock(hashtext('toys_pregao.market'))`;

		const [account] = await tx<{ cash: number; shares: number }[]>`
			select cash, shares
			from toys_pregao.accounts
			where trader = ${input.trader}
			for update
		`;
		if (!account) {
			throw new MarketError(400, "Unknown trader");
		}

		const [reserved] = await tx<{ cash: number; shares: number }[]>`
			select
				coalesce(sum(case when side = 'buy' then price * (quantity - filled) else 0 end), 0)::int as cash,
				coalesce(sum(case when side = 'sell' then quantity - filled else 0 end), 0)::int as shares
			from toys_pregao.orders
			where trader = ${input.trader} and status = 'open' and quantity > filled
		`;
		const availableCash = account.cash - reserved.cash;
		const availableShares = account.shares - reserved.shares;

		if (input.side === "buy") {
			if (input.price * input.quantity > availableCash) {
				throw new MarketError(422, "Insufficient available cash");
			}
		} else if (input.quantity > availableShares) {
			throw new MarketError(422, "Insufficient available shares");
		}

		const [orderSequence] = await tx<{ id: number }[]>`
			select (coalesce(max(id), 0) + 1)::int as id from toys_pregao.orders
		`;
		const orderId = orderSequence.id;
		await tx`
			insert into toys_pregao.orders (id, side, price, quantity, filled, status, trader)
			values (${orderId}, ${input.side}, ${input.price}, ${input.quantity}, 0, 'open', ${input.trader})
		`;

		const candidates: Candidate[] =
			input.side === "buy"
				? await tx<Candidate[]>`
						select id, trader, price, (quantity - filled)::int as remaining
						from toys_pregao.orders
						where status = 'open'
							and side = 'sell'
							and trader <> ${input.trader}
							and price <= ${input.price}
							and quantity > filled
						order by price asc, id asc
						for update
					`
				: await tx<Candidate[]>`
						select id, trader, price, (quantity - filled)::int as remaining
						from toys_pregao.orders
						where status = 'open'
							and side = 'buy'
							and trader <> ${input.trader}
							and price >= ${input.price}
							and quantity > filled
						order by price desc, id asc
						for update
					`;

		const [tradeSequence] = await tx<{ id: number }[]>`
			select (coalesce(max(id), 0) + 1)::int as id from toys_pregao.trades
		`;
		let nextTradeId = tradeSequence.id;
		let remaining = input.quantity;
		let filled = 0;

		for (const candidate of candidates) {
			if (remaining === 0) {
				break;
			}
			const quantity = Math.min(remaining, candidate.remaining);
			if (quantity <= 0) {
				continue;
			}
			const price = candidate.price;
			const notional = price * quantity;
			const buyer = input.side === "buy" ? input.trader : candidate.trader;
			const seller = input.side === "buy" ? candidate.trader : input.trader;
			const buyOrderId = input.side === "buy" ? orderId : candidate.id;
			const sellOrderId = input.side === "buy" ? candidate.id : orderId;

			await tx`
				update toys_pregao.orders
				set filled = filled + ${quantity},
					status = case when filled + ${quantity} >= quantity then 'filled' else 'open' end
				where id = ${candidate.id}
			`;
			await tx`
				update toys_pregao.orders
				set filled = filled + ${quantity},
					status = case when filled + ${quantity} >= quantity then 'filled' else 'open' end
				where id = ${orderId}
			`;
			await tx`
				update toys_pregao.accounts
				set cash = cash - ${notional}, shares = shares + ${quantity}
				where trader = ${buyer}
			`;
			await tx`
				update toys_pregao.accounts
				set cash = cash + ${notional}, shares = shares - ${quantity}
				where trader = ${seller}
			`;
			await tx`
				insert into toys_pregao.trades
					(id, buyer, seller, price, quantity, buy_order_id, sell_order_id)
				values
					(${nextTradeId}, ${buyer}, ${seller}, ${price}, ${quantity}, ${buyOrderId}, ${sellOrderId})
			`;
			// The fixture has a fixed session: fills update its last price bar.
			await tx`
				update toys_pregao.candles
				set high = greatest(high, ${price}),
					low = least(low, ${price}),
					"close" = ${price},
					volume = volume + ${quantity}
				where minute = (select max(minute) from toys_pregao.candles)
			`;

			nextTradeId += 1;
			filled += quantity;
			remaining -= quantity;
			candidate.remaining -= quantity;
		}

		return { id: orderId, filled };
	});
}
