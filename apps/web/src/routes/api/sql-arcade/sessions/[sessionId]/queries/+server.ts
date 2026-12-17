import type { RequestEvent } from "@sveltejs/kit";
import {
	arcadeErrorResponse,
	createArcadeQuery
} from "../../../../../../lib/server/arcade.ts";
import { getSql } from "../../../../../../lib/server/db.ts";

export async function POST(event: RequestEvent): Promise<Response> {
	let payload: unknown;
	try {
		payload = await event.request.json();
	} catch {
		return Response.json(
			{
				error: "Invalid JSON body",
				code: "INVALID_JSON",
				explanation: "Envie um objeto JSON com o campo sql."
			},
			{ status: 400 }
		);
	}
	const sql =
		typeof payload === "object" && payload !== null && !Array.isArray(payload)
			? (payload as { sql?: unknown }).sql
			: undefined;
	try {
		const result = await createArcadeQuery(getSql(), event.params.sessionId ?? "", sql);
		return Response.json(result);
	} catch (error) {
		return arcadeErrorResponse(error);
	}
}
