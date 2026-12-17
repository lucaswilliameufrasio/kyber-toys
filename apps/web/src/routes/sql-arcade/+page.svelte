<svelte:head>
	<title>SQL Arcade · Kyber Toys</title>
</svelte:head>

<script lang="ts">
	import { onMount } from "svelte";
	import { formatInteger } from "../../lib/format.ts";

	type ArcadeRow = Record<string, unknown>;
	type ResultStatus = "idle" | "connecting" | "live" | "reconnecting" | "error";

	interface ArcadeErrorState {
		code: string;
		error: string;
		explanation: string;
	}

	interface ArcadeLimits {
		maxSqlLength: number;
		maxRows: number;
		timeoutMs: number;
		sessionTtlMs: number;
	}

	interface Example {
		id: string;
		label: string;
		sql: string;
	}

	const EXAMPLES: readonly Example[] = [
		{
			id: "leaderboard",
			label: "Placar por jogador",
			sql: `select p.name, sum(s.points)::int as points, count(*)::int as runs
from scores s
join players p on p.id = s.player_id
group by p.name
order by points desc, p.name;`
		},
		{
			id: "games",
			label: "Partidas com jogador",
			sql: `select s.id, p.name as player, p.team, s.level, s.points
from scores s
join players p on p.id = s.player_id
order by s.id;`
		},
		{
			id: "teams",
			label: "Pontos por equipe",
			sql: `select p.team, count(distinct p.id)::int as players, sum(s.points)::int as points
from players p
join scores s on s.player_id = p.id
group by p.team
order by points desc;`
		},
		{
			id: "refusal",
			label: "Exemplo de recusa: now()",
			sql: "select now() as horario;"
		}
	];

	const DEFAULT_SQL = EXAMPLES[0].sql;
	const PLAYER_NAMES: Record<number, string> = { 1: "ada", 2: "grace", 3: "linus" };

	let sqlText = $state(DEFAULT_SQL);
	let sessionId = $state<string | null>(null);
	let limits = $state<ArcadeLimits | null>(null);
	let sessionStarting = $state(false);
	let sessionExpired = $state(false);
	let sessionError = $state<string | null>(null);

	let running = $state(false);
	let simulating = $state(false);
	let rows = $state<ArcadeRow[]>([]);
	let columns = $state<string[]>([]);
	let hasResult = $state(false);
	let resultStatus = $state<ResultStatus>("idle");
	let queryError = $state<ArcadeErrorState | null>(null);
	let changedKeys = $state<Set<string>>(new Set());
	let changeCount = $state(0);
	let lastUpdate = $state<number | null>(null);
	let lastRound = $state<string | null>(null);
	let actionError = $state<string | null>(null);

	let source: EventSource | null = null;
	let lostTimer: ReturnType<typeof setTimeout> | undefined;

	const canRun = $derived(Boolean(sessionId) && !sessionExpired && !running && !sessionStarting);
	const canSimulate = $derived(Boolean(sessionId) && !sessionExpired && !simulating && !sessionStarting);
	const resultLabel = $derived(
		resultStatus === "live"
			? "Ao vivo"
			: resultStatus === "connecting"
				? "Conectando…"
				: resultStatus === "reconnecting"
					? "Reconectando…"
					: resultStatus === "error"
						? "Com erro"
						: "Aguardando"
	);

	onMount(() => {
		void startSession();
		const onPageHide = (event: PageTransitionEvent) => {
			if (event.persisted) {
				return;
			}
			closeEventSource();
			const id = sessionId;
			if (id) {
				sessionId = null;
				void fetch(`/api/sql-arcade/sessions/${id}`, {
					method: "DELETE",
					headers: { "content-type": "application/json" },
					keepalive: true
				}).catch(() => {});
			}
		};
		window.addEventListener("pagehide", onPageHide);
		return () => {
			window.removeEventListener("pagehide", onPageHide);
			closeEventSource();
			const id = sessionId;
			if (id) {
				void fetch(`/api/sql-arcade/sessions/${id}`, {
					method: "DELETE",
					headers: { "content-type": "application/json" },
					keepalive: true
				}).catch(() => {});
			}
		};
	});

	function closeEventSource(): void {
		if (lostTimer !== undefined) {
			clearTimeout(lostTimer);
			lostTimer = undefined;
		}
		const current = source;
		source = null;
		current?.close();
	}

	function resetResult(): void {
		closeEventSource();
		rows = [];
		columns = [];
		hasResult = false;
		resultStatus = "idle";
		queryError = null;
		changedKeys = new Set();
		changeCount = 0;
		lastUpdate = null;
	}

	function rowSignature(row: ArcadeRow): string {
		try {
			return JSON.stringify(row);
		} catch {
			return String(row);
		}
	}

	function formatCell(value: unknown): string {
		if (value === null) {
			return "NULL";
		}
		if (typeof value === "object") {
			try {
				return JSON.stringify(value);
			} catch {
				return String(value);
			}
		}
		return String(value);
	}

	function errorTitle(code: string): string {
		switch (code) {
			case "QUERY_TIMEOUT":
				return "Limite de tempo atingido";
			case "RESULT_TOO_LARGE":
				return "Resultado grande demais";
			case "KYBER_REFUSED":
				return "Consulta não suportada ao vivo";
			case "PERMISSION_DENIED":
				return "Acesso fora do sandbox";
			case "SYNTAX_ERROR":
				return "Erro de sintaxe";
			case "UNDEFINED_TABLE":
				return "Tabela não encontrada";
			case "UNDEFINED_COLUMN":
				return "Coluna não encontrada";
			case "UNSUPPORTED_STATEMENT":
				return "Somente consultas SELECT";
			case "EMPTY_SQL":
			case "INVALID_SQL":
				return "Consulta vazia";
			case "SQL_TOO_LONG":
				return "Consulta longa demais";
			case "SESSION_NOT_FOUND":
			case "SESSION_EXPIRED":
				return "Sessão encerrada";
			case "STREAM_LOST":
				return "Stream interrompido";
			default:
				return "Consulta não executada";
		}
	}

	function timeText(timestamp: number | null): string {
		if (timestamp === null) {
			return "—";
		}
		return new Date(timestamp).toLocaleTimeString("pt-BR", {
			hour: "2-digit",
			minute: "2-digit",
			second: "2-digit"
		});
	}

	function errorFromPayload(
		payload: unknown,
		fallback: { code: string; error: string; explanation: string }
	): ArcadeErrorState {
		if (typeof payload === "object" && payload !== null) {
			const record = payload as Record<string, unknown>;
			return {
				code: typeof record.code === "string" ? record.code : fallback.code,
				error: typeof record.error === "string" ? record.error : fallback.error,
				explanation:
					typeof record.explanation === "string" ? record.explanation : fallback.explanation
			};
		}
		return fallback;
	}

	function showQueryError(error: ArcadeErrorState): void {
		closeEventSource();
		queryError = error;
		resultStatus = "error";
		hasResult = false;
		rows = [];
		columns = [];
		changedKeys = new Set();
		changeCount = 0;
		if (error.code === "SESSION_NOT_FOUND" || error.code === "SESSION_EXPIRED") {
			sessionExpired = true;
		}
	}

	async function startSession(): Promise<void> {
		if (sessionStarting) {
			return;
		}
		const previous = sessionId;
		sessionStarting = true;
		sessionError = null;
		sessionExpired = false;
		actionError = null;
		lastRound = null;
		resetResult();
		if (previous) {
			sessionId = null;
			void fetch(`/api/sql-arcade/sessions/${previous}`, {
				method: "DELETE",
				headers: { "content-type": "application/json" },
				keepalive: true
			}).catch(() => {});
		}
		try {
			const response = await fetch("/api/sql-arcade/sessions", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}"
			});
			const payload: unknown = await response.json().catch(() => null);
			if (
				!response.ok ||
				typeof payload !== "object" ||
				payload === null ||
				typeof (payload as { sessionId?: unknown }).sessionId !== "string"
			) {
				throw new Error(
					errorFromPayload(payload, {
						code: "SANDBOX_UNAVAILABLE",
						error: "Could not create sandbox session",
						explanation:
							"Não foi possível criar a sessão descartável agora. Tente novamente em instantes."
					}).explanation
				);
			}
			const created = payload as {
				sessionId: string;
				limits?: ArcadeLimits;
			};
			sessionId = created.sessionId;
			limits = created.limits ?? null;
		} catch (error) {
			sessionError =
				error instanceof Error && error.message
					? error.message
					: "Não foi possível criar a sessão descartável agora.";
			sessionId = null;
		} finally {
			sessionStarting = false;
		}
	}

	function handleStreamError(es: EventSource, payload: ArcadeErrorState): void {
		if (es !== source) {
			return;
		}
		showQueryError(payload);
	}

	function handleNetworkError(es: EventSource): void {
		if (es !== source) {
			return;
		}
		if (resultStatus !== "error") {
			resultStatus = "reconnecting";
		}
		if (lostTimer !== undefined) {
			clearTimeout(lostTimer);
		}
		lostTimer = setTimeout(() => {
			lostTimer = undefined;
			if (es !== source) {
				return;
			}
			if (resultStatus !== "error") {
				showQueryError({
					code: "STREAM_LOST",
					error: "Query stream connection was closed.",
					explanation:
						"A conexão com o resultado ao vivo caiu. Execute a consulta novamente; o teu SQL continua no editor."
				});
			}
		}, 4000);
	}

	function connectStream(streamId: string): void {
		closeEventSource();
		resultStatus = "connecting";
		const es = new EventSource(`/api/sql-arcade/streams/${streamId}`);
		source = es;

		const accept = (event: Event) => {
			if (es !== source) {
				return;
			}
			try {
				const payload: unknown = JSON.parse((event as MessageEvent<string>).data);
				if (
					typeof payload !== "object" ||
					payload === null ||
					!Array.isArray((payload as { data?: unknown }).data)
				) {
					throw new Error("Unexpected payload");
				}
				const record = payload as {
					type?: string;
					data: ArcadeRow[];
					columns?: unknown;
				};
				const nextRows = record.data;
				const nextColumns = Array.isArray(record.columns)
					? record.columns.filter((column): column is string => typeof column === "string")
					: nextRows.length > 0 && typeof nextRows[0] === "object" && nextRows[0] !== null
						? Object.keys(nextRows[0])
						: [];
				if (event.type === "snapshot" || !hasResult) {
					changedKeys = new Set();
					changeCount = 0;
				} else {
					const previous = new Set(rows.map(rowSignature));
					const changed = new Set<string>();
					for (const row of nextRows) {
						const signature = rowSignature(row);
						if (!previous.has(signature)) {
							changed.add(signature);
						}
					}
					changedKeys = changed;
					changeCount = changed.size;
				}
				rows = nextRows;
				columns = nextColumns;
				hasResult = true;
				queryError = null;
				resultStatus = "live";
				lastUpdate = Date.now();
				if (lostTimer !== undefined) {
					clearTimeout(lostTimer);
					lostTimer = undefined;
				}
			} catch {
				showQueryError({
					code: "INVALID_STREAM",
					error: "Unexpected live result payload",
					explanation:
						"O resultado ao vivo chegou em um formato inesperado. Execute a consulta novamente."
				});
			}
		};

		es.addEventListener("snapshot", accept);
		es.addEventListener("change", accept);
		es.addEventListener("error", (event) => {
			if (es !== source) {
				return;
			}
			if (event instanceof MessageEvent && typeof event.data === "string" && event.data.length > 0) {
				let payload: unknown = null;
				try {
					payload = JSON.parse(event.data);
				} catch {
					payload = null;
				}
				handleStreamError(
					es,
					errorFromPayload(payload, {
						code: "QUERY_ERROR",
						error: "The live query was interrupted.",
						explanation:
							"A consulta ao vivo foi interrompida. Ajuste o SQL e execute novamente."
					})
				);
			} else {
				handleNetworkError(es);
			}
		});
	}

	async function runQuery(): Promise<void> {
		if (!sessionId || running || sessionExpired) {
			return;
		}
		running = true;
		actionError = null;
		lastRound = null;
		resetResult();
		try {
			const response = await fetch(`/api/sql-arcade/sessions/${sessionId}/queries`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ sql: sqlText })
			});
			const payload: unknown = await response.json().catch(() => null);
			if (!response.ok) {
				showQueryError(
					errorFromPayload(payload, {
						code: "QUERY_ERROR",
						error: "Query could not be executed",
						explanation:
							"A consulta não pôde ser executada. Confira o SQL e tente novamente."
					})
				);
				return;
			}
			if (
				typeof payload !== "object" ||
				payload === null ||
				typeof (payload as { streamId?: unknown }).streamId !== "string" ||
				!Array.isArray((payload as { rows?: unknown }).rows)
			) {
				throw new Error("Unexpected query response");
			}
			const result = payload as {
				streamId: string;
				rows: ArcadeRow[];
				columns?: unknown;
				limits?: ArcadeLimits;
			};
			rows = result.rows;
			columns = Array.isArray(result.columns)
				? result.columns.filter((column): column is string => typeof column === "string")
				: result.rows.length > 0 && typeof result.rows[0] === "object" && result.rows[0] !== null
					? Object.keys(result.rows[0])
					: [];
			limits = result.limits ?? limits;
			hasResult = true;
			changedKeys = new Set();
			changeCount = 0;
			lastUpdate = Date.now();
			resultStatus = "connecting";
			connectStream(result.streamId);
		} catch (error) {
			showQueryError({
				code: "REQUEST_FAILED",
				error: error instanceof Error ? error.message : String(error),
				explanation:
					"Não foi possível falar com o SQL Arcade agora. Verifique se o servidor está disponível e tente novamente."
			});
		} finally {
			running = false;
		}
	}

	async function simulateGame(): Promise<void> {
		if (!sessionId || simulating || sessionExpired) {
			return;
		}
		simulating = true;
		actionError = null;
		try {
			const response = await fetch(`/api/sql-arcade/sessions/${sessionId}/simulate`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}"
			});
			const payload: unknown = await response.json().catch(() => null);
			if (!response.ok) {
				const info = errorFromPayload(payload, {
					code: "SIMULATION_FAILED",
					error: "Could not insert simulated game",
					explanation: "Não foi possível inserir uma nova rodada no sandbox agora."
				});
				if (info.code === "SESSION_NOT_FOUND" || info.code === "SESSION_EXPIRED") {
					sessionExpired = true;
				}
				throw new Error(info.explanation);
			}
			const game =
				typeof payload === "object" &&
				payload !== null &&
				typeof (payload as { game?: unknown }).game === "object" &&
				(payload as { game?: unknown }).game !== null
					? (payload as { game: { id: number; playerId: number; points: number } }).game
					: null;
			lastRound = game
				? `Rodada #${game.id} inserida para ${PLAYER_NAMES[game.playerId] ?? `jogador ${game.playerId}`} (+${formatInteger(game.points)} pontos).`
				: "Nova rodada inserida.";
		} catch (error) {
			actionError =
				error instanceof Error && error.message
					? error.message
					: "Não foi possível inserir uma nova rodada no sandbox agora.";
		} finally {
			simulating = false;
		}
	}

	function handleEditorKeydown(event: KeyboardEvent): void {
		if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
			event.preventDefault();
			void runQuery();
			return;
		}
		if (event.key === "Tab" && !event.shiftKey) {
			event.preventDefault();
			const target = event.currentTarget as HTMLTextAreaElement;
			const start = target.selectionStart;
			const end = target.selectionEnd;
			sqlText = `${sqlText.slice(0, start)}  ${sqlText.slice(end)}`;
			queueMicrotask(() => {
				target.selectionStart = start + 2;
				target.selectionEnd = start + 2;
			});
		}
	}

	function applyExample(event: Event): void {
		const select = event.currentTarget as HTMLSelectElement;
		const example = EXAMPLES.find((item) => item.id === select.value);
		select.value = "";
		if (example) {
			sqlText = example.sql;
		}
	}
</script>

<div class="page">
	<header class="page-head">
		<div>
			<p class="eyebrow">Kyber Toys · SQL Arcade</p>
			<h1>SQL Arcade</h1>
			<p class="lede">
				Escreva um SELECT e veja o resultado se atualizar quando o sandbox mudar. Cada visita
				ganha tabelas descartáveis e um papel somente leitura; o SQL nunca sai do editor quando
				uma consulta é recusada.
			</p>
		</div>
		<div class="head-actions">
			<span class="session-chip mono">
				{sessionStarting
					? "criando sandbox…"
					: sessionExpired
						? "sessão expirada"
						: sessionId
							? "sandbox descartável"
							: "sem sessão"}
			</span>
			<button
				type="button"
				class="btn"
				disabled={sessionStarting}
				onclick={() => startSession()}>
				{sessionStarting ? "Criando…" : "Nova sessão"}
			</button>
		</div>
	</header>

	{#if sessionError}
		<div class="banner" role="alert">
			<span>{sessionError}</span>
			<button class="btn" onclick={() => startSession()}>Tentar novamente</button>
		</div>
	{/if}
	{#if actionError}
		<div class="banner" role="alert"><span>{actionError}</span></div>
	{/if}

	<section class="workbench card" aria-labelledby="editor-title">
		<div class="editor-pane">
			<div class="pane-head">
				<div>
					<h2 id="editor-title">Consulta SQL</h2>
					<p>SELECT ao vivo · somente leitura · Ctrl/⌘ + Enter executa</p>
				</div>
				<div class="editor-actions">
					<label class="example-select">
						<span class="sr-only">Carregar exemplo de consulta</span>
						<select onchange={applyExample} aria-label="Carregar exemplo de consulta">
							<option value="">Exemplos…</option>
							{#each EXAMPLES as example (example.id)}
								<option value={example.id}>{example.label}</option>
							{/each}
						</select>
					</label>
					<button
						type="button"
						class="btn"
						disabled={!canSimulate}
						onclick={() => simulateGame()}>
						{simulating ? "Inserindo…" : "Simular rodada"}
					</button>
					<button
						type="button"
						class="btn btn-primary"
						disabled={!canRun}
						onclick={() => runQuery()}>
						{running ? "Executando…" : "Executar ao vivo"}
					</button>
				</div>
			</div>
			<div class="editor-wrap">
				<textarea
					class="editor"
					aria-label="Editor de consulta SQL"
					bind:value={sqlText}
					onkeydown={handleEditorKeydown}
					spellcheck="false"
					autocapitalize="off"
					autocomplete="off"
					autocorrect="off"
					placeholder="select * from scores;"></textarea>
			</div>
			<div class="editor-foot">
				<span>
					Tabelas: <code>players(id, name, team)</code> ·
					<code>scores(id, player_id, level, points)</code>
				</span>
				<span class="limits">
					Limites: {limits
						? `${limits.maxRows} linhas · ${limits.timeoutMs} ms`
						: "200 linhas · 500 ms"} · somente SELECT
				</span>
			</div>
		</div>

		<div class="result-pane" aria-label="Resultado da consulta">
			<div class="pane-head result-head">
				<div>
					<h2>Resultado</h2>
					<p>Atualiza sozinho quando o sandbox muda</p>
				</div>
				<div class="result-meta">
					<span
						class="status"
						class:live={resultStatus === "live"}
						class:reconnecting={resultStatus === "reconnecting" || resultStatus === "connecting"}
						class:error={resultStatus === "error"}
					>
						<i aria-hidden="true"></i>{resultLabel}
					</span>
					{#if hasResult}
						<span class="count-pill mono"
							>{rows.length} {rows.length === 1 ? "linha" : "linhas"}</span
						>
					{/if}
				</div>
			</div>

			{#if queryError}
				<div class="query-error" role="alert">
					<div class="error-top">
						<span class="error-code mono">{queryError.code}</span>
						<h3>{errorTitle(queryError.code)}</h3>
					</div>
					<p class="error-explanation">{queryError.explanation}</p>
					<details>
						<summary>Mensagem original do servidor</summary>
						<pre>{queryError.error}</pre>
					</details>
					<p class="error-tip">
						Teu SQL continua no editor. Ajuste a consulta e execute novamente.
					</p>
				</div>
			{:else if !hasResult}
				<div class="result-empty">
					<p class="empty-title">
						{#if running}
							Executando consulta…
						{:else if resultStatus === "connecting"}
							Conectando ao resultado…
						{:else if sessionStarting}
							Preparando sandbox descartável…
						{:else if sessionExpired}
							Sessão expirada
						{:else if sessionError}
							Sandbox indisponível
						{:else if !sessionId}
							Criando sandbox…
						{:else}
							Pronto para executar
						{/if}
					</p>
					<p class="sub">
						{#if sessionExpired}
							A sessão descartável expirou por inatividade. Crie uma nova sessão para continuar; o
							SQL permanece no editor.
						{:else}
							Execute um SELECT para ver as linhas ao vivo. Depois use <strong>Simular rodada</strong>
							para inserir um jogo e observar o resultado mudar.
						{/if}
					</p>
					{#if sessionExpired}
						<button type="button" class="btn" onclick={() => startSession()}>
							Criar nova sessão
						</button>
					{/if}
				</div>
			{:else}
				{#if resultStatus === "reconnecting"}
					<div class="reconnect-note" role="status">
						Conexão com o resultado interrompida; tentando reconectar…
					</div>
				{/if}
				<div class="result-table-wrap">
					{#if rows.length === 0}
						<div class="result-empty compact">
							<p class="empty-title">0 linhas</p>
							<p class="sub">
								A consulta foi aceita e continua ao vivo; nenhuma linha corresponde ao resultado
								atual.
							</p>
						</div>
					{:else}
						<table class="result-table">
							<thead>
								<tr>
									<th scope="col" class="row-index">#</th>
									{#each columns as column (column)}
										<th scope="col">{column}</th>
									{/each}
								</tr>
							</thead>
							<tbody>
								{#each rows as row, index (index)}
									{@const signature = rowSignature(row)}
									<tr class:changed={changedKeys.has(signature)}>
										<td class="row-index">{index + 1}</td>
										{#each columns as column (column)}
											<td>
												{#if row[column] === null}
													<span class="null">NULL</span>
												{:else}
													{formatCell(row[column])}
												{/if}
											</td>
										{/each}
									</tr>
								{/each}
							</tbody>
						</table>
					{/if}
				</div>
				<div class="result-foot">
					<span>{lastRound ?? `Atualizado às ${timeText(lastUpdate)}`}</span>
					{#if changeCount > 0}
						<span class="change-note">
							● {changeCount}
							{changeCount === 1 ? "linha nova ou alterada" : "linhas novas ou alteradas"} nesta
							atualização
						</span>
					{/if}
				</div>
			{/if}
		</div>
	</section>

	<details class="sql-panel">
		<summary>
			<span>Notas SQL e limites do sandbox</span>
			<small>PostgreSQL 19 · Kyber · papel somente leitura</small>
		</summary>
		<pre>-- Cada sessão cria um schema e um papel NOLOGIN descartáveis:
--   GRANT USAGE ON SCHEMA arcade_... TO sql_arcade_...;
--   GRANT SELECT ON ALL TABLES IN SCHEMA arcade_... TO sql_arcade_...;
-- O watch roda como sql.as com search_path no schema da sessão, por isso
-- players e scores não precisam de prefixo e outra sessão não é visível.
-- Limites: 200 linhas, 500 ms por consulta e 20 min de inatividade.
-- O resultado é envolvido por:
--   select * from (&lt;teu SELECT&gt;) as sandbox_result limit 201;
-- Kyber recusa now(), random(), sequências, catálogos e tabelas não rastreadas.</pre>
	</details>
</div>

<style>
	.page {
		width: min(1200px, 94%);
		margin: 0 auto;
		padding: 22px 0 8px;
	}

	.page-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 12px 20px;
		margin-bottom: 14px;
	}

	.eyebrow {
		margin-bottom: 5px;
		color: var(--blue);
		font: 11px var(--mono);
		letter-spacing: 0.05em;
		text-transform: uppercase;
	}

	h1 {
		margin-bottom: 5px;
		font-size: clamp(26px, 3vw, 34px);
		line-height: 1.2;
		letter-spacing: -1px;
	}

	.lede {
		max-width: 780px;
		margin-bottom: 0;
		color: var(--sub);
		font-size: 14px;
	}

	.head-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 10px;
		padding-top: 5px;
	}

	.session-chip {
		padding: 5px 8px;
		border: 1px solid var(--line);
		border-radius: 5px;
		background: var(--paper);
		color: var(--sub);
		font-size: 11px;
		white-space: nowrap;
	}

	.workbench {
		display: flex;
		flex-direction: column;
	}

	.editor-pane {
		display: flex;
		flex-direction: column;
	}

	.pane-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 8px 12px;
		padding: 10px 13px;
		border-bottom: 1px solid var(--line);
	}

	.pane-head h2 {
		margin: 0;
		font-size: 14px;
		letter-spacing: -0.2px;
	}

	.pane-head p {
		margin: 1px 0 0;
		color: var(--sub);
		font-size: 11px;
	}

	.editor-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 7px;
	}

	.example-select select {
		height: 30px;
		max-width: 190px;
		padding: 0 7px;
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--soft);
		color: var(--text);
		font-size: 12px;
		font-weight: 500;
	}

	.example-select select:hover {
		border-color: var(--line-strong);
		background: var(--raised);
	}

	.editor-wrap {
		background: #0f141e;
	}

	.editor {
		display: block;
		width: 100%;
		min-height: 230px;
		max-height: 520px;
		padding: 15px 16px;
		border: 0;
		border-radius: 0;
		background: #0f141e;
		color: #d7e3f4;
		font: 13.5px/1.65 var(--mono);
		tab-size: 2;
		resize: vertical;
		caret-color: var(--blue);
	}

	.editor:focus {
		outline: none;
		box-shadow: inset 0 0 0 1px #365e92;
	}

	.editor::placeholder {
		color: #627089;
	}

	.editor-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 4px 14px;
		padding: 7px 13px;
		border-top: 1px solid var(--line);
		border-bottom: 1px solid var(--line);
		background: var(--soft);
		color: var(--sub);
		font-size: 11px;
	}

	.editor-foot code {
		color: #c1d4ee;
		font: 11px var(--mono);
	}

	.editor-foot .limits {
		color: var(--faint);
		white-space: nowrap;
	}

	.result-pane {
		display: flex;
		flex-direction: column;
		min-height: 280px;
	}

	.result-head {
		background: var(--paper);
	}

	.result-meta {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px 11px;
	}

	.result-meta .status.error {
		color: var(--down);
	}

	.result-meta .status.error i {
		background: var(--down);
	}

	.count-pill {
		padding: 2px 7px;
		border: 1px solid var(--line);
		border-radius: 99px;
		color: var(--sub);
		font-size: 11px;
		white-space: nowrap;
	}

	.result-empty {
		display: flex;
		flex: 1;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 7px;
		padding: 42px 24px;
		text-align: center;
	}

	.result-empty.compact {
		padding: 28px 20px;
	}

	.empty-title {
		margin: 0;
		font-size: 15px;
		font-weight: 600;
	}

	.result-empty .sub {
		max-width: 540px;
		margin: 0 0 5px;
		font-size: 13px;
		line-height: 1.5;
	}

	.result-table-wrap {
		max-height: 360px;
		overflow: auto;
		scrollbar-color: var(--line-strong) transparent;
	}

	.result-table {
		width: 100%;
		border-collapse: collapse;
		font: 12.5px var(--mono);
	}

	.result-table th {
		position: sticky;
		top: 0;
		z-index: 1;
		height: 32px;
		padding: 0 12px;
		border-bottom: 1px solid var(--line);
		background: var(--soft);
		color: var(--sub);
		font: 500 11px var(--sans);
		text-align: left;
		white-space: nowrap;
	}

	.result-table td {
		height: 31px;
		padding: 0 12px;
		border-bottom: 1px solid rgba(43, 48, 58, 0.65);
		text-align: left;
		white-space: nowrap;
	}

	.result-table td.row-index,
	.result-table th.row-index {
		width: 1%;
		padding-left: 14px;
		padding-right: 8px;
		color: var(--faint);
		text-align: right;
		user-select: none;
	}

	.result-table tr.changed td {
		background: rgba(67, 217, 172, 0.1);
		color: #d9fff4;
	}

	.result-table tr.changed td:first-child {
		box-shadow: inset 2px 0 var(--up);
		color: var(--up);
	}

	.null {
		color: var(--faint);
		font-style: italic;
	}

	.result-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 4px 12px;
		min-height: 32px;
		margin-top: auto;
		padding: 6px 13px;
		border-top: 1px solid var(--line);
		background: var(--soft);
		color: var(--faint);
		font-size: 11px;
	}

	.change-note {
		color: var(--up);
	}

	.reconnect-note {
		padding: 7px 13px;
		border-bottom: 1px solid var(--line);
		background: #2a2112;
		color: #ffd898;
		font-size: 12px;
	}

	.query-error {
		padding: 18px 16px 20px;
	}

	.error-top {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px 10px;
		margin-bottom: 8px;
	}

	.error-code {
		padding: 2px 7px;
		border: 1px solid #7d3f4a;
		border-radius: 4px;
		background: #2a171b;
		color: #ffb3bd;
		font-size: 10px;
	}

	.error-top h3 {
		margin: 0;
		font-size: 15px;
	}

	.error-explanation {
		max-width: 790px;
		margin: 0 0 11px;
		color: var(--text);
		font-size: 13px;
		line-height: 1.55;
	}

	.query-error details {
		margin-bottom: 10px;
		font-size: 12px;
	}

	.query-error summary {
		color: var(--sub);
		cursor: pointer;
	}

	.query-error pre {
		margin: 7px 0 0;
		padding: 10px 12px;
		overflow: auto;
		border: 1px solid var(--line);
		border-radius: 5px;
		background: #0f141e;
		color: #c1d4ee;
		font: 11.5px/1.55 var(--mono);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.error-tip {
		margin: 0;
		color: var(--sub);
		font-size: 12px;
	}

	.sql-panel {
		margin-top: 14px;
	}

	.sql-panel summary {
		padding: 11px 14px;
	}

	.sql-panel pre {
		padding: 14px;
		font-size: 12px;
	}

	@media (max-width: 760px) {
		.page {
			width: 94%;
			padding-top: 16px;
		}

		.page-head {
			margin-bottom: 11px;
		}

		.head-actions {
			padding-top: 0;
		}

		.pane-head {
			align-items: flex-start;
			padding: 9px 10px;
		}

		.editor-actions {
			width: 100%;
		}

		.example-select {
			flex: 1;
		}

		.example-select select {
			width: 100%;
			max-width: none;
		}

		.editor-actions .btn {
			flex: 1;
			padding: 8px 7px;
			font-size: 11.5px;
		}

		.editor {
			min-height: 200px;
			padding: 12px;
			font-size: 12.5px;
		}

		.editor-foot {
			padding: 7px 10px;
			font-size: 10px;
		}

		.editor-foot .limits {
			white-space: normal;
		}

		.result-table-wrap {
			max-height: 330px;
		}

		.result-foot {
			padding: 6px 10px;
		}

		.query-error {
			padding: 14px 12px 16px;
		}

		.sql-panel summary small {
			display: none;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.example-select select,
		.editor {
			transition: none;
		}
	}
</style>
