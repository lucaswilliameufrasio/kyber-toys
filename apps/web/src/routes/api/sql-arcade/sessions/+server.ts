import { arcadeErrorResponse, createArcadeSession } from "../../../../lib/server/arcade.ts";
import { getSql } from "../../../../lib/server/db.ts";

export async function POST(): Promise<Response> {
	try {
		const session = await createArcadeSession(getSql());
		return Response.json(session, { status: 201 });
	} catch (error) {
		return arcadeErrorResponse(error);
	}
}
