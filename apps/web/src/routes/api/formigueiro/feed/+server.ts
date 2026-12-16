import type { RequestEvent } from "@sveltejs/kit";
import { getFeed } from "../../../../lib/server/colony.ts";
import { getSql } from "../../../../lib/server/db.ts";

export async function GET(event: RequestEvent): Promise<Response> {
	const raw = event.url.searchParams.get("after");
	const after = raw === null || raw === "" ? 0 : Number(raw);
	if (raw !== null && raw !== "" && (!/^\d+$/.test(raw) || !Number.isSafeInteger(after))) {
		return Response.json({ error: "after must be a non-negative integer" }, { status: 400 });
	}
	try {
		return Response.json({ events: await getFeed(getSql(), after) });
	} catch {
		return Response.json({ error: "Town unavailable" }, { status: 503 });
	}
}
