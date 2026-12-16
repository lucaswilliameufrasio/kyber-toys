export type Trader = "ada" | "lin" | "grace";
export type TradeSide = "buy" | "sell";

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

export type FrontierRole = "north" | "south" | "east";
export type FrontierOwner = FrontierRole | "neutral";
export type FrontierTerrain = "forest" | "field" | "hill" | "water";

export interface FrontierTileRow {
	x: number;
	y: number;
	owner: FrontierOwner;
	terrain: FrontierTerrain;
}

export interface FrontierRankingRow {
	owner: FrontierOwner;
	tiles: number;
}

export type TownRole = "forager" | "builder" | "trader";
export type TownEventKind = "job" | "trade";

export interface FormigueiroRow {
	tick: number;
	seed: number;
	id: number;
	name: string;
	role: TownRole;
	food: number;
	coins: number;
	trades: number;
	traded: number;
	volume: number;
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
	side: TradeSide;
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
