import { TownError, verifyReplay } from "../../../../lib/server/colony.ts";
import { getSql } from "../../../../lib/server/db.ts";

export async function POST(): Promise<Response> {
	try {
		return Response.json(await verifyReplay(getSql()));
	} catch (error) {
		if (error instanceof TownError) {
			return Response.json({ error: error.message }, { status: error.status });
		}
		return Response.json({ error: "Town unavailable" }, { status: 503 });
	}
}
