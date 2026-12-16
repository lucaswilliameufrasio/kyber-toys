import type { LiveQuery, Sql, WatchOptions } from "kybersql";
import { TOY_NAMES, type ToyName } from "../sse.ts";
import * as market from "./market.ts";

export interface RadarRow {
	path: string;
	claims: number;
	conflicts: number;
	agents: string[];
	tokens: number;
	cost_cents: number;
}

export interface PregaoRow {
	side: string;
	price: number;
	remaining: number;
	orders: number;
}

export interface FronteirasRow {
	x: number;
	y: number;
	owner: string;
	terrain: string;
}

export interface FormigueiroRow {
	tick: number;
	id: number;
	name: string;
	role: string;
	food: number;
	trades: number;
	traded: number;
}

export interface SqlArcadeRow {
	player: string;
	total: number;
	runs: number;
	best_level: number;
}

export interface ToyRows {
	radar: RadarRow;
	pregao: PregaoRow;
	fronteiras: FronteirasRow;
	formigueiro: FormigueiroRow;
	"sql-arcade": SqlArcadeRow;
}

export interface ToyDefinition<Name extends ToyName> {
	readonly name: Name;
	readonly schema: string;
	readonly createStatements: readonly string[];
	readonly seedStatements: readonly string[];
	readonly key: (row: ToyRows[Name]) => string;
	watch(
		sql: Sql,
		options: WatchOptions<ToyRows[Name][]>,
		url: URL
	): Promise<LiveQuery<ToyRows[Name][]>>;
}

function parseViewport(url: URL) {
	const read = (name: string, fallback: number): number => {
		const raw = url.searchParams.get(name);
		if (raw === null || raw === "") {
			return fallback;
		}
		if (!/^-?\d+$/.test(raw)) {
			throw new RangeError(`${name} must be an integer`);
		}
		const value = Number(raw);
		if (!Number.isSafeInteger(value)) {
			throw new RangeError(`${name} is out of range`);
		}
		return value;
	};

	const xMin = read("xMin", 0);
	const yMin = read("yMin", 0);
	const xMax = read("xMax", 2);
	const yMax = read("yMax", 2);

	if (xMin > xMax || yMin > yMax) {
		throw new RangeError("viewport minimum must not exceed maximum");
	}
	if (xMax - xMin > 20 || yMax - yMin > 20) {
		throw new RangeError("viewport is too large (maximum 21x21 tiles)");
	}

	return { xMin, yMin, xMax, yMax };
}

export const TOYS = {
	radar: {
		name: "radar",
		schema: "toys_radar",
		createStatements: [
			`create table toys_radar.claims (
				id integer primary key,
				path text not null,
				agent text not null,
				tokens integer not null check (tokens >= 0),
				cost_cents integer not null check (cost_cents >= 0),
				unique (agent, path)
			)`
		],
		seedStatements: [
			`insert into toys_radar.claims (id, path, agent, tokens, cost_cents) values
				(1, 'src/server.ts', 'Ada', 7000, 37),
				(2, 'src/server.ts', 'Lin', 5840, 31),
				(3, 'README.md', 'Ada', 1309, 7),
				(4, 'src/queue.ts', 'Grace', 8412, 42),
				(5, 'db/schema.sql', 'Ada', 6205, 31),
				(6, 'tests/api.ts', 'Lin', 4872, 25),
				(7, 'src/routes.ts', 'Grace', 3142, 16)`
		],
		key: (row) => row.path,
		watch(sql, options) {
			return sql<RadarRow[]>`
				select path,
					count(*)::int as claims,
					(count(*) > 1)::int as conflicts,
					array_agg(agent order by agent) as agents,
					sum(tokens)::int as tokens,
					sum(cost_cents)::int as cost_cents
				from toys_radar.claims
				group by path
				order by claims desc, tokens desc, path
			`.watch(options);
		}
	},
	pregao: {
		name: "pregao",
		schema: "toys_pregao",
		createStatements: market.createStatements,
		seedStatements: market.seedStatements,
		key: (row) => `${row.side}:${row.price}`,
		watch(sql, options) {
			return sql<PregaoRow[]>`
				select side,
					price,
					coalesce(sum(quantity - filled), 0)::int as remaining,
					count(*)::int as orders
				from toys_pregao.orders
				where status = 'open'
				group by side, price
				order by side, price desc
			`.watch(options);
		}
	},
	fronteiras: {
		name: "fronteiras",
		schema: "toys_fronteiras",
		createStatements: [
			`create table toys_fronteiras.tiles (
				x integer not null,
				y integer not null,
				owner text not null,
				terrain text not null,
				primary key (x, y)
			)`
		],
		seedStatements: [
			`insert into toys_fronteiras.tiles (x, y, owner, terrain) values
				(0, 0, 'north', 'forest'), (1, 0, 'north', 'forest'), (2, 0, 'south', 'hill'),
				(0, 1, 'north', 'field'), (1, 1, 'south', 'field'), (2, 1, 'south', 'hill'),
				(0, 2, 'north', 'field'), (1, 2, 'south', 'field'), (2, 2, 'south', 'forest'),
				(3, 0, 'east', 'forest'), (3, 1, 'east', 'field')`
		],
		key: (row) => `${row.x},${row.y}`,
		watch(sql, options, url) {
			const { xMin, yMin, xMax, yMax } = parseViewport(url);
			return sql<FronteirasRow[]>`
				select x, y, owner, terrain
				from toys_fronteiras.tiles
				where x between ${xMin} and ${xMax}
					and y between ${yMin} and ${yMax}
				order by y, x
			`.watch(options);
		}
	},
	formigueiro: {
		name: "formigueiro",
		schema: "toys_formigueiro",
		createStatements: [
			`create table toys_formigueiro.world (
				id integer primary key check (id = 1),
				tick integer not null
			)`,
			`create table toys_formigueiro.residents (
				id integer primary key,
				name text not null,
				role text not null,
				food integer not null
			)`,
			`create table toys_formigueiro.trades (
				id integer primary key,
				resident_id integer not null references toys_formigueiro.residents(id) on delete cascade,
				item text not null,
				quantity integer not null,
				price integer not null
			)`
		],
		seedStatements: [
			`insert into toys_formigueiro.world (id, tick) values (1, 12)`,
			`insert into toys_formigueiro.residents (id, name, role, food) values
				(1, 'Amber', 'forager', 18),
				(2, 'Bark', 'builder', 9),
				(3, 'Cinder', 'trader', 24)`,
			`insert into toys_formigueiro.trades (id, resident_id, item, quantity, price) values
				(1, 1, 'seeds', 4, 6),
				(2, 2, 'sap', 2, 5),
				(3, 3, 'berries', 3, 9)`
		],
		key: (row) => String(row.id),
		watch(sql, options) {
			return sql<FormigueiroRow[]>`
				select w.tick,
					r.id,
					r.name,
					r.role,
					r.food,
					count(t.id)::int as trades,
					coalesce(sum(t.quantity), 0)::int as traded
				from toys_formigueiro.world w
				cross join toys_formigueiro.residents r
				left join toys_formigueiro.trades t on t.resident_id = r.id
				group by w.tick, r.id
				order by r.id
			`.watch(options);
		}
	},
	"sql-arcade": {
		name: "sql-arcade",
		schema: "toys_sql_arcade",
		createStatements: [
			`create table toys_sql_arcade.scores (
				id integer primary key,
				player text not null,
				level integer not null,
				points integer not null
			)`
		],
		seedStatements: [
			`insert into toys_sql_arcade.scores (id, player, level, points) values
				(1, 'ada', 1, 120),
				(2, 'ada', 2, 180),
				(3, 'grace', 1, 150),
				(4, 'linus', 3, 140),
				(5, 'grace', 2, 210)`
		],
		key: (row) => row.player,
		watch(sql, options) {
			return sql<SqlArcadeRow[]>`
				select player,
					sum(points)::int as total,
					count(*)::int as runs,
					max(level)::int as best_level
				from toys_sql_arcade.scores
				group by player
				order by total desc, player
			`.watch(options);
		}
	}
} satisfies { [Name in ToyName]: ToyDefinition<Name> };

export function toyNames(): readonly ToyName[] {
	return TOY_NAMES;
}
