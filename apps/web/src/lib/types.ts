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
