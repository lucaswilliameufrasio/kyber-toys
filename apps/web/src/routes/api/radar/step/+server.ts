import { getSql } from "../../../../lib/server/db.ts";

// Move one simulated agent; every observer sees the same resulting conflict.
export async function POST(): Promise<Response> {
	const sql = getSql();
	try {
		const [row] = await sql`
			update toys_radar.claims
			set path = case when path = 'src/server.ts' then 'src/client.ts' else 'src/server.ts' end,
				tokens = tokens + 200, cost_cents = cost_cents + 1
			where id = 2 and agent = 'Lin'
			returning agent, path
		`;
		if (!row) {
			return Response.json({ error: "Seed Radar before stepping" }, { status: 409 });
		}
		return Response.json(row);
	} catch {
		return Response.json({ error: "Radar unavailable" }, { status: 503 });
	}
}
