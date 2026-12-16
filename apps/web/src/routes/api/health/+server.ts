import { getSql } from "../../../lib/server/db.ts";

export async function GET(): Promise<Response> {
	try {
		await getSql()`select kyber.version()`;
		return Response.json({ status: "ready" });
	} catch {
		return Response.json({ status: "unavailable" }, { status: 503 });
	}
}
