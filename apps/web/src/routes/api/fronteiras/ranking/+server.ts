import { getSql } from "../../../../lib/server/db.ts";
import { getRanking } from "../../../../lib/server/fronteiras.ts";

export async function GET(): Promise<Response> {
	try {
		return Response.json({ ranking: await getRanking(getSql()) });
	} catch {
		return Response.json({ error: "Frontier unavailable" }, { status: 503 });
	}
}
