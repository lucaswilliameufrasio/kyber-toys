import { untrack } from "svelte";

export type LiveStatus = "connecting" | "live" | "reconnecting";
export type LiveUpdate = "snapshot" | "change";

/**
 * Browser-side EventSource wrapper. The server sends full row sets, so a
 * snapshot replaces local state; no replay or partial-diff merging is needed.
 */
export class LiveResource<Row> {
	rows = $state<Row[]>([]);
	status = $state<LiveStatus>("connecting");
	error = $state<string | null>(null);
	updates = $state(0);

	#endpoint: string;
	#toy: string;
	#onUpdate: ((kind: LiveUpdate) => void) | undefined;
	#source: EventSource | null = null;
	#retry: ReturnType<typeof setTimeout> | null = null;
	#active = false;

	constructor(endpoint: string, onUpdate?: (kind: LiveUpdate) => void) {
		this.#endpoint = endpoint;
		this.#toy = endpoint.split("?")[0];
		this.#onUpdate = onUpdate;
	}

	setEndpoint(endpoint: string): void {
		if (endpoint === this.#endpoint) {
			return;
		}
		this.#endpoint = endpoint;
		this.#toy = endpoint.split("?")[0];
		if (!this.#active) {
			return;
		}
		this.#clearRetry();
		this.#closeSource();
		this.rows = [];
		this.error = null;
		this.updates = 0;
		this.status = "connecting";
		untrack(() => this.#open());
	}

	connect(): void {
		if (this.#active) {
			return;
		}
		this.#active = true;
		// Opening reads status; keep that read out of a caller's $effect.
		untrack(() => this.#open());
	}

	disconnect(): void {
		this.#active = false;
		this.#clearRetry();
		this.#closeSource();
	}

	retryNow(): void {
		if (!this.#active) {
			return;
		}
		this.#clearRetry();
		this.#closeSource();
		this.#open();
	}

	#open(): void {
		if (!this.#active) {
			return;
		}
		this.#clearRetry();
		if (this.status === "reconnecting") {
			this.error = null;
		}
		const source = new EventSource(`/api/${this.#endpoint}`);
		this.#source = source;

		const accept = (event: Event) => {
			if (this.#source !== source) {
				return;
			}
			try {
				const payload: unknown = JSON.parse((event as MessageEvent<string>).data);
				if (typeof payload !== "object" || payload === null) {
					throw new Error("Invalid payload");
				}
				const record = payload as { toy?: unknown; data?: unknown };
				if (record.toy !== this.#toy || !Array.isArray(record.data)) {
					throw new Error("Unexpected payload");
				}
				this.rows = record.data as Row[];
				this.status = "live";
				this.error = null;
				this.updates += 1;
				this.#onUpdate?.(event.type === "change" ? "change" : "snapshot");
			} catch {
				this.#fail("Não foi possível ler os dados ao vivo.");
			}
		};

		source.addEventListener("snapshot", accept);
		source.addEventListener("change", accept);
		source.addEventListener("error", (event) => {
			if (this.#source !== source) {
				return;
			}
			if (event instanceof MessageEvent && typeof event.data === "string" && event.data.length > 0) {
				let message = "A consulta ao vivo foi interrompida.";
				try {
					const payload: unknown = JSON.parse(event.data);
					if (
						typeof payload === "object" &&
						payload !== null &&
						typeof (payload as { error?: unknown }).error === "string"
					) {
						message = (payload as { error: string }).error;
					}
				} catch {
					// Keep the generic message.
				}
				this.#fail(message);
			} else if (source.readyState === EventSource.CLOSED) {
				this.#fail("Conexão encerrada. Tentando novamente…");
			} else {
				this.status = "reconnecting";
				this.error = "Conexão interrompida. Tentando novamente…";
			}
		});
		source.onopen = () => {
			if (this.#source !== source) {
				return;
			}
			if (this.status !== "live") {
				this.status = this.updates > 0 ? "reconnecting" : "connecting";
			}
		};
	}

	#fail(message: string): void {
		this.error = message;
		this.status = "reconnecting";
		this.#closeSource();
		if (this.#active) {
			this.#retry = setTimeout(() => {
				this.#retry = null;
				this.#open();
			}, 2500);
		}
	}

	#closeSource(): void {
		const source = this.#source;
		this.#source = null;
		source?.close();
	}

	#clearRetry(): void {
		if (this.#retry !== null) {
			clearTimeout(this.#retry);
			this.#retry = null;
		}
	}
}
