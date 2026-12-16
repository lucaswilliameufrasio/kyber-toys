import type { RequestEvent } from "@sveltejs/kit";
import type { LiveBatch, LiveQuery } from "kybersql";
import {
	encodeSse,
	type ChangePayload,
	type ErrorPayload,
	type SnapshotPayload,
	type ToyName
} from "../sse.ts";
import { getSql } from "./db.ts";
import type { ToyDefinition, ToyRows } from "./toys.ts";

const DEFAULT_WATCH_TIMEOUT_MS = 15_000;

function watchTimeoutMs(): number {
	const raw = process.env.KYBER_TOYS_WATCH_TIMEOUT_MS;
	if (!raw) {
		return DEFAULT_WATCH_TIMEOUT_MS;
	}
	const parsed = Number(raw);
	return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : DEFAULT_WATCH_TIMEOUT_MS;
}

function errorResponse(toy: ToyName, error: string, status: number): Response {
	const payload: ErrorPayload<ToyName> = { type: "error", toy, error };
	return Response.json(payload, { status });
}

export async function handleToy<Name extends ToyName>(
	def: ToyDefinition<Name>,
	event: RequestEvent
): Promise<Response> {
	const controller = new AbortController();
	const timeout = watchTimeoutMs();
	let timedOut = false;

	const timer = setTimeout(() => {
		timedOut = true;
		controller.abort(new Error(`initial snapshot timed out after ${timeout}ms`));
	}, timeout);

	let onAbort = () => {
		if (!controller.signal.aborted) {
			controller.abort(new Error("request aborted"));
		}
	};
	const requestAbort = () => {
		onAbort();
	};

	if (event.request.signal.aborted) {
		onAbort();
	} else {
		event.request.signal.addEventListener("abort", requestAbort, { once: true });
	}

	let live: LiveQuery<ToyRows[Name][]>;
	try {
		live = await def.watch(
			getSql(),
			{
				signal: controller.signal,
				key: def.key
			},
			event.url
		);
	} catch (error) {
		clearTimeout(timer);
		event.request.signal.removeEventListener("abort", requestAbort);
		controller.abort();
		if (error instanceof RangeError) {
			return errorResponse(def.name, error.message, 400);
		}
		if (timedOut) {
			return errorResponse(def.name, `initial snapshot timed out after ${timeout}ms`, 504);
		}
		if (event.request.signal.aborted) {
			return errorResponse(def.name, "request aborted", 499);
		}
		return errorResponse(def.name, "Live query unavailable", 503);
	}

	clearTimeout(timer);

	if (controller.signal.aborted) {
		await live.close().catch(() => {});
		event.request.signal.removeEventListener("abort", requestAbort);
		if (timedOut) {
			return errorResponse(def.name, `initial snapshot timed out after ${timeout}ms`, 504);
		}
		return errorResponse(def.name, "request aborted", 499);
	}

	let closed = false;
	let closing: Promise<void> | undefined;
	let closeStream: (() => void) | undefined;

	const iterator: AsyncIterator<LiveBatch<ToyRows[Name][]>> = live.batches()[Symbol.asyncIterator]();

	function cleanup(): Promise<void> {
		if (closed) {
			return closing ?? Promise.resolve();
		}
		closed = true;
		clearTimeout(timer);
		event.request.signal.removeEventListener("abort", requestAbort);
		if (!controller.signal.aborted) {
			controller.abort(new Error("stream closed"));
		}

		const closeLive = live.close().catch(() => {});
		let closeIterator: Promise<unknown>;
		try {
			closeIterator = iterator.return?.() ?? Promise.resolve();
		} catch {
			closeIterator = Promise.resolve();
		}
		closing = Promise.allSettled([closeLive, closeIterator]).then(() => {});
		return closing;
	}

	onAbort = () => {
		const wasClosed = closed;
		void cleanup().finally(() => {
			if (!wasClosed) {
				try {
					closeStream?.();
				} catch {
					// The stream may already be cancelled by the adapter.
				}
			}
		});
	};

	const snapshot: SnapshotPayload<Name, ToyRows[Name]> = {
		type: "snapshot",
		toy: def.name,
		data: live.initialData as ToyRows[Name][]
	};

	const stream = new ReadableStream<Uint8Array>({
		start(streamController) {
			closeStream = () => streamController.close();
			streamController.enqueue(encodeSse("snapshot", snapshot));
		},
		async pull(streamController) {
			if (closed) {
				return;
			}
			try {
				const next = await iterator.next();
				if (closed) {
					return;
				}
				if (!next.done) {
					const batch = next.value;
					const payload: ChangePayload<Name, ToyRows[Name]> = {
						type: "change",
						toy: def.name,
						data: batch.value,
						changes: batch.events,
						txids: [...batch.txids],
						resynced: batch.resynced
					};
					streamController.enqueue(encodeSse("change", payload));
					return;
				}
			} catch {
				if (closed) {
					return;
				}
				const payload: ErrorPayload<Name> = {
					type: "error",
					toy: def.name,
					error: "Live query interrupted"
				};
				streamController.enqueue(encodeSse("error", payload));
			}
			streamController.close();
			await cleanup();
		},
		cancel() {
			return cleanup();
		}
	});

	return new Response(stream, {
		headers: {
			"cache-control": "no-cache, no-transform",
			connection: "keep-alive",
			"content-type": "text/event-stream; charset=utf-8",
			"x-accel-buffering": "no"
		}
	});
}
