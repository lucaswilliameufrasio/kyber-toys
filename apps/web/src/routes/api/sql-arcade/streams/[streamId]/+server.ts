import type { RequestEvent } from "@sveltejs/kit";
import type { LiveBatch } from "kybersql";
import { encodeSse } from "../../../../../lib/sse.ts";
import {
	ARCADE_LIMITS,
	ARCADE_TOY,
	arcadeColumnsOf,
	arcadeErrorResponse,
	type ArcadeRows,
	type ArcadeStream,
	claimArcadeStream,
	closeArcadeStream,
	describeArcadeError
} from "../../../../../lib/server/arcade.ts";

function snapshotPayload(stream: ArcadeStream) {
	return {
		type: "snapshot",
		toy: ARCADE_TOY,
		data: stream.initialRows,
		columns: stream.columns,
		rowCount: stream.initialRows.length
	};
}

function changePayload(rows: ArcadeRows, batch: LiveBatch<ArcadeRows>) {
	return {
		type: "change",
		toy: ARCADE_TOY,
		data: rows,
		columns: arcadeColumnsOf(rows),
		rowCount: rows.length,
		txids: [...batch.txids],
		resynced: batch.resynced
	};
}

export function GET(event: RequestEvent): Response {
	let stream: ArcadeStream;
	try {
		stream = claimArcadeStream(event.params.streamId ?? "");
	} catch (error) {
		return arcadeErrorResponse(error);
	}

	const iterator = stream.live.batches()[Symbol.asyncIterator]();
	let closed = false;
	let closing: Promise<void> | undefined;
	let closeStream: (() => void) | undefined;

	function cleanup(): Promise<void> {
		if (closed) {
			return closing ?? Promise.resolve();
		}
		closed = true;
		event.request.signal.removeEventListener("abort", onAbort);
		let closeIterator: Promise<unknown>;
		try {
			closeIterator = iterator.return?.() ?? Promise.resolve();
		} catch {
			closeIterator = Promise.resolve();
		}
		closing = Promise.allSettled([closeArcadeStream(stream.id), closeIterator]).then(() => {});
		return closing;
	}

	const onAbort = () => {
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

	if (event.request.signal.aborted) {
		onAbort();
	} else {
		event.request.signal.addEventListener("abort", onAbort, { once: true });
	}

	const responseStream = new ReadableStream<Uint8Array>({
		start(controller) {
			closeStream = () => controller.close();
			controller.enqueue(encodeSse("snapshot", snapshotPayload(stream)));
		},
		async pull(controller) {
			if (closed) {
				return;
			}
			try {
				const next = await iterator.next();
				if (closed) {
					return;
				}
				if (!next.done) {
					const rows = next.value.value;
					if (!Array.isArray(rows)) {
						const info = describeArcadeError(new Error("Result is not a row list"));
						controller.enqueue(
							encodeSse("error", {
								type: "error",
								toy: ARCADE_TOY,
								code: "NOT_A_RESULT_SET",
								error: info.message,
								explanation: info.explanation
							})
						);
						controller.close();
						await cleanup();
						return;
					}
					if (rows.length > ARCADE_LIMITS.maxRows) {
						controller.enqueue(
							encodeSse("error", {
								type: "error",
								toy: ARCADE_TOY,
								code: "RESULT_TOO_LARGE",
								error: `Query returned more than ${ARCADE_LIMITS.maxRows} rows`,
								explanation: `O resultado passou do limite de ${ARCADE_LIMITS.maxRows} linhas. Adicione WHERE, agregue com GROUP BY ou use LIMIT ${ARCADE_LIMITS.maxRows}.`
							})
						);
						controller.close();
						await cleanup();
						return;
					}
					controller.enqueue(encodeSse("change", changePayload(rows, next.value)));
					return;
				}
			} catch (error) {
				if (closed) {
					return;
				}
				const info = describeArcadeError(error);
				try {
					controller.enqueue(
						encodeSse("error", {
							type: "error",
							toy: ARCADE_TOY,
							code: info.code,
							error: info.message,
							explanation: info.explanation
						})
					);
				} catch {
					// The client is already gone.
				}
			}
			try {
				controller.close();
			} catch {
				// The stream was already closed.
			}
			await cleanup();
		},
		cancel() {
			return cleanup();
		}
	});

	return new Response(responseStream, {
		headers: {
			"cache-control": "no-cache, no-transform",
			connection: "keep-alive",
			"content-type": "text/event-stream; charset=utf-8",
			"x-accel-buffering": "no"
		}
	});
}
