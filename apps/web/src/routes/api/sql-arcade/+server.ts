import { handleToy } from "../../../lib/server/handler.ts";
import { TOYS } from "../../../lib/server/toys.ts";

export function GET(event: Parameters<typeof handleToy>[1]): Promise<Response> {
	return handleToy(TOYS["sql-arcade"], event);
}
