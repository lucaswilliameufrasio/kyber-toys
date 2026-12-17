import type { RequestEvent } from "@sveltejs/kit";
import { arcadeErrorResponse, deleteArcadeSession } from "../../../../../lib/server/arcade.ts";
import { getSql } from "../../../../../lib/server/db.ts";

export async function DELETE(event: RequestEvent): Promise<Response> {
	try {
		const closed = await deleteArcadeSession(getSql(), event.params.sessionId ?? "");
		return Response.json({ closed: true, existed: closed });
	} catch (error) {
		return arcadeErrorResponse(error);
	}
}
