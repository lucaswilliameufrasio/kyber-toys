import type { LiveEvent } from "kybersql";

export const TOY_NAMES = [
	"radar",
	"pregao",
	"fronteiras",
	"formigueiro",
	"sql-arcade"
] as const;

export type ToyName = (typeof TOY_NAMES)[number];

export interface SnapshotPayload<Toy extends ToyName, Row> {
	type: "snapshot";
	toy: Toy;
	data: Row[];
}

export interface ChangePayload<Toy extends ToyName, Row> {
	type: "change";
	toy: Toy;
	data: Row[];
	changes: LiveEvent<Row[]>[];
	txids: string[];
	resynced: boolean;
}

export interface ErrorPayload<Toy extends ToyName> {
	type: "error";
	toy: Toy;
	error: string;
}

export type SseEventName = "snapshot" | "change" | "error";

const encoder = new TextEncoder();

export function encodeSse(event: SseEventName, payload: unknown): Uint8Array {
	return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

export function isToyName(value: string): value is ToyName {
	return (TOY_NAMES as readonly string[]).includes(value);
}
