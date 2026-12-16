import type { Sql } from "kybersql";

export const FRONTIER_ROLES = ["north", "south", "east"] as const;
export type FrontierRole = (typeof FRONTIER_ROLES)[number];
export type FrontierOwner = FrontierRole | "neutral";
export type FrontierTerrain = "forest" | "field" | "hill" | "water";

export interface FrontierTile {
	x: number;
	y: number;
	owner: FrontierOwner;
	terrain: FrontierTerrain;
}

export interface FrontierRanking {
	owner: FrontierOwner;
	tiles: number;
}

export class FrontierError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.name = "FrontierError";
		this.status = status;
	}
}

const tiles: FrontierTile[] = [];
const rows: Array<{ y: number; owners: FrontierOwner[]; terrains: FrontierTerrain[] }> = [
	{
		y: 0,
		owners: ["north", "north", "north", "neutral", "neutral", "neutral", "neutral"],
		terrains: ["forest", "forest", "hill", "field", "field", "hill", "forest"]
	},
	{
		y: 1,
		owners: ["north", "north", "neutral", "neutral", "east", "east", "east"],
		terrains: ["forest", "hill", "field", "water", "hill", "forest", "forest"]
	},
	{
		y: 2,
		owners: ["north", "south", "neutral", "neutral", "east", "east", "east"],
		terrains: ["field", "field", "field", "water", "hill", "forest", "forest"]
	},
	{
		y: 3,
		owners: ["neutral", "south", "south", "south", "neutral", "east", "east"],
		terrains: ["forest", "field", "field", "hill", "field", "hill", "forest"]
	},
	{
		y: 4,
		owners: ["neutral", "neutral", "south", "south", "south", "neutral", "neutral"],
		terrains: ["field", "forest", "hill", "field", "forest", "field", "hill"]
	}
];
for (const row of rows) {
	row.owners.forEach((owner, x) => {
		tiles.push({ x, y: row.y, owner, terrain: row.terrains[x] });
	});
}

export const FRONTIER_TILES: readonly FrontierTile[] = tiles;

export function frontierRoleFromParam(value: string | null): FrontierRole {
	if (value === null || value === "") {
		return "north";
	}
	if ((FRONTIER_ROLES as readonly string[]).includes(value)) {
		return value as FrontierRole;
	}
	throw new RangeError("role must be north, south or east");
}

export function frontierDbRole(role: FrontierRole): string {
	return `frontier_${role}`;
}

export function isVisibleTo(tile: FrontierTile, owner: FrontierOwner): boolean {
	if (owner === "neutral") {
		return true;
	}
	if (tile.owner === owner) {
		return true;
	}
	return FRONTIER_TILES.some(
		(neighbor) =>
			neighbor.owner === owner && Math.abs(neighbor.x - tile.x) + Math.abs(neighbor.y - tile.y) === 1
	);
}

export function canExpand(tile: FrontierTile, role: FrontierRole): boolean {
	if (tile.owner !== "neutral" || tile.terrain === "water") {
		return false;
	}
	return FRONTIER_TILES.some(
		(neighbor) =>
			neighbor.owner === role && Math.abs(neighbor.x - tile.x) + Math.abs(neighbor.y - tile.y) === 1
	);
}

const tileValues = FRONTIER_TILES.map(
	(tile) => `(${tile.x}, ${tile.y}, '${tile.owner}', '${tile.terrain}')`
).join(", ");

export const fronteirasCreateStatements = [
	`do $roles$
	begin
		if not exists (select 1 from pg_roles where rolname = 'frontier_north') then
			create role frontier_north nologin;
		end if;
		if not exists (select 1 from pg_roles where rolname = 'frontier_south') then
			create role frontier_south nologin;
		end if;
		if not exists (select 1 from pg_roles where rolname = 'frontier_east') then
			create role frontier_east nologin;
		end if;
	end
	$roles$`,
	`create table toys_fronteiras.tiles (
		x integer not null,
		y integer not null,
		owner text not null check (owner in ('north', 'south', 'east', 'neutral')),
		terrain text not null check (terrain in ('forest', 'field', 'hill', 'water')),
		primary key (x, y)
	)`,
	`grant usage on schema toys_fronteiras to frontier_north, frontier_south, frontier_east`,
	`grant select on toys_fronteiras.tiles to frontier_north, frontier_south, frontier_east`,
	`alter table toys_fronteiras.tiles enable row level security`,
	`create function toys_fronteiras.role_can_see(viewer text, tx integer, ty integer)
	returns boolean
	language sql
	stable
	security definer
	set search_path = pg_catalog, toys_fronteiras
	as $fn$
		select exists (
			select 1
			from toys_fronteiras.tiles t
			where t.x = tx and t.y = ty
				and (
					t.owner = viewer
					or exists (
						select 1
						from toys_fronteiras.tiles n
						where n.owner = viewer
							and abs(n.x - t.x) + abs(n.y - t.y) = 1
					)
				)
		)
	$fn$`,
	`grant execute on function toys_fronteiras.role_can_see(text, integer, integer)
		to frontier_north, frontier_south, frontier_east`,
	`create policy frontier_north_visible on toys_fronteiras.tiles
		for select to frontier_north using (toys_fronteiras.role_can_see('north', x, y))`,
	`create policy frontier_south_visible on toys_fronteiras.tiles
		for select to frontier_south using (toys_fronteiras.role_can_see('south', x, y))`,
	`create policy frontier_east_visible on toys_fronteiras.tiles
		for select to frontier_east using (toys_fronteiras.role_can_see('east', x, y))`
] as const;

export const fronteirasSeedStatements = [
	`insert into toys_fronteiras.tiles (x, y, owner, terrain) values ${tileValues}`
] as const;

function parseExpansion(raw: unknown): { role: FrontierRole; x: number; y: number } {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		throw new FrontierError(400, "Body must be a JSON object");
	}
	const { role, x, y } = raw as Record<string, unknown>;
	if (typeof role !== "string" || !(FRONTIER_ROLES as readonly string[]).includes(role)) {
		throw new FrontierError(400, "role must be north, south or east");
	}
	if (
		typeof x !== "number" ||
		!Number.isSafeInteger(x) ||
		typeof y !== "number" ||
		!Number.isSafeInteger(y) ||
		x < 0 ||
		y < 0 ||
		x > 20 ||
		y > 20
	) {
		throw new FrontierError(400, "x and y must be integers between 0 and 20");
	}
	return { role: role as FrontierRole, x, y };
}

export async function getRanking(sql: Sql): Promise<FrontierRanking[]> {
	return sql<FrontierRanking[]>`
		select owner, count(*)::int as tiles
		from toys_fronteiras.tiles
		group by owner
		order by tiles desc, owner
	`;
}

export async function expandTile(sql: Sql, raw: unknown): Promise<FrontierTile> {
	const input = parseExpansion(raw);
	const rows = await sql<FrontierTile[]>`
		update toys_fronteiras.tiles t
		set owner = ${input.role}
		where t.x = ${input.x}
			and t.y = ${input.y}
			and t.owner = 'neutral'
			and t.terrain <> 'water'
			and exists (
				select 1
				from toys_fronteiras.tiles n
				where n.owner = ${input.role}
					and abs(n.x - t.x) + abs(n.y - t.y) = 1
			)
		returning x, y, owner, terrain
	`;
	if (rows.length === 0) {
		throw new FrontierError(409, "Tile is not available for expansion");
	}
	return rows[0];
}
