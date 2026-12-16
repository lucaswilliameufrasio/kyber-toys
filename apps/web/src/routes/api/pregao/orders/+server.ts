import type { RequestEvent } from "@sveltejs/kit";
import { getSql } from "../../../../lib/server/db.ts";
import { getMarket, MarketError, placeOrder } from "../../../../lib/server/market.ts";

export async function GET(): Promise<Response> {
	try {
		return Response.json(await getMarket(getSql()));
	} catch {
		return Response.json({ error: "Market unavailable" }, { status: 503 });
	}
}

export async function POST(event: RequestEvent): Promise<Response> {
	let payload: unknown;
	try {
		payload = await event.request.json();
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}

	try {
		const result = await placeOrder(getSql(), payload);
		return Response.json(result, { status: 201 });
	} catch (error) {
		if (error instanceof MarketError) {
			return Response.json({ error: error.message }, { status: error.status });
		}
		return Response.json({ error: "Market unavailable" }, { status: 503 });
	}
}
