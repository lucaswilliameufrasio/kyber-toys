import type { RequestEvent } from "@sveltejs/kit";
import {
	arcadeErrorResponse,
	simulateArcadeGame
} from "../../../../../../lib/server/arcade.ts";
import { getSql } from "../../../../../../lib/server/db.ts";

export async function POST(event: RequestEvent): Promise<Response> {
	try {
		const game = await simulateArcadeGame(getSql(), event.params.sessionId ?? "");
		return Response.json({ game }, { status: 201 });
	} catch (error) {
		return arcadeErrorResponse(error);
	}
}
