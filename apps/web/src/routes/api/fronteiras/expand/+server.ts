import type { RequestEvent } from "@sveltejs/kit";
import { getSql } from "../../../../lib/server/db.ts";
import { expandTile, FrontierError } from "../../../../lib/server/fronteiras.ts";

export async function POST(event: RequestEvent): Promise<Response> {
	let payload: unknown;
	try {
		payload = await event.request.json();
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}
	try {
		const tile = await expandTile(getSql(), payload);
		return Response.json({ tile }, { status: 201 });
	} catch (error) {
		if (error instanceof FrontierError) {
			return Response.json({ error: error.message }, { status: error.status });
		}
		return Response.json({ error: "Frontier unavailable" }, { status: 503 });
	}
}
