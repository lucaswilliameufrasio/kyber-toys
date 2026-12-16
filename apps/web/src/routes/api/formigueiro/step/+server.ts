import type { RequestEvent } from "@sveltejs/kit";
import { advanceTownDb, parseStep, TownError } from "../../../../lib/server/colony.ts";
import { getSql } from "../../../../lib/server/db.ts";

export async function POST(event: RequestEvent): Promise<Response> {
	let payload: unknown;
	try {
		const text = await event.request.text();
		payload = text.trim() ? JSON.parse(text) : {};
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}
	try {
		const ticks = parseStep(payload);
		const result = await advanceTownDb(getSql(), ticks);
		return Response.json(result);
	} catch (error) {
		if (error instanceof TownError) {
			return Response.json({ error: error.message }, { status: error.status });
		}
		return Response.json({ error: "Town unavailable" }, { status: 503 });
	}
}
