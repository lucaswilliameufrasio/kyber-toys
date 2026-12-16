<svelte:head>
	<title>Formigueiro · Kyber Toys</title>
</svelte:head>

<script lang="ts">
	import StatusBadge from "../../lib/components/StatusBadge.svelte";
	import { formatInteger } from "../../lib/format.ts";
	import { LiveResource } from "../../lib/live.svelte.ts";
	import type {
		FormigueiroRow,
		ReplayResult,
		TownFeedEvent,
		TownRole
	} from "../../lib/types.ts";

	const ROLE_LABEL: Record<TownRole, string> = {
		forager: "Coletor",
		builder: "Construtor",
		trader: "Comerciante"
	};
	const NODES = [
		{ id: 1, left: 20, top: 27 },
		{ id: 2, left: 79, top: 24 },
		{ id: 3, left: 50, top: 76 }
	] as const;
	const ROUTES = [
		{ key: "1-2", a: 1, b: 2, d: "M 20 27 Q 49 7 79 24" },
		{ key: "2-3", a: 2, b: 3, d: "M 79 24 Q 82 53 50 76" },
		{ key: "1-3", a: 1, b: 3, d: "M 50 76 Q 21 61 20 27" }
	] as const;

	let feedTimer: ReturnType<typeof setTimeout> | undefined;
	const stream = new LiveResource<FormigueiroRow>("formigueiro", () => {
		scheduleFeedRefresh();
	});

	let feed = $state<TownFeedEvent[]>([]);
	let feedError = $state<string | null>(null);
	let feedLoading = $state(false);
	let feedRequest = 0;
	let selectedResidentId = $state<number | null>(null);
	let steppingTicks = $state<number | null>(null);
	let actionError = $state<string | null>(null);
	let actionNote = $state<string | null>(null);
	let replay = $state<ReplayResult | null>(null);
	let replayError = $state<string | null>(null);
	let replayChecking = $state(false);

	$effect(() => {
		stream.connect();
		void loadFeed();
		return () => {
			stream.disconnect();
			if (feedTimer !== undefined) {
				clearTimeout(feedTimer);
				feedTimer = undefined;
			}
		};
	});

	const rows = $derived(stream.rows);
	const tick = $derived(rows[0]?.tick ?? null);
	const seed = $derived(rows[0]?.seed ?? null);
	const population = $derived(rows.length);
	const totalFood = $derived(rows.reduce((sum, row) => sum + row.food, 0));
	const totalCoins = $derived(rows.reduce((sum, row) => sum + row.coins, 0));
	const totalTrades = $derived(rows.reduce((sum, row) => sum + row.trades, 0));
	const totalVolume = $derived(rows.reduce((sum, row) => sum + row.volume, 0));
	const selected = $derived(rows.find((row) => row.id === selectedResidentId) ?? null);
	const selectedFeed = $derived(
		selected
			? feed.filter((event) => event.residentId === selected.id || event.buyerId === selected.id)
			: feed
	);
	const activeRoutes = $derived.by(() => {
		const active = new Set<string>();
		for (const event of feed) {
			if (event.kind !== "trade" || event.buyerId === null) {
				continue;
			}
			active.add(`${Math.min(event.residentId, event.buyerId)}-${Math.max(event.residentId, event.buyerId)}`);
		}
		return active;
	});

	function scheduleFeedRefresh(): void {
		if (feedTimer !== undefined) {
			clearTimeout(feedTimer);
		}
		feedTimer = setTimeout(() => {
			feedTimer = undefined;
			void loadFeed();
		}, 80);
	}

	async function loadFeed(): Promise<void> {
		const requestId = ++feedRequest;
		feedLoading = true;
		try {
			const response = await fetch("/api/formigueiro/feed", {
				headers: { accept: "application/json" }
			});
			const payload: unknown = await response.json().catch(() => null);
			if (
				!response.ok ||
				typeof payload !== "object" ||
				payload === null ||
				!Array.isArray((payload as { events?: unknown }).events)
			) {
				throw new Error("Feed unavailable");
			}
			if (requestId !== feedRequest) {
				return;
			}
			feed = (payload as { events: TownFeedEvent[] }).events;
			feedError = null;
		} catch {
			if (requestId !== feedRequest) {
				return;
			}
			feedError = "Não foi possível atualizar o feed de eventos.";
		} finally {
			if (requestId === feedRequest) {
				feedLoading = false;
			}
		}
	}

	function toggleResident(id: number): void {
		selectedResidentId = selectedResidentId === id ? null : id;
	}

	function clearMessages(): void {
		actionError = null;
		actionNote = null;
	}

	async function advance(ticks: number): Promise<void> {
		if (steppingTicks !== null) {
			return;
		}
		steppingTicks = ticks;
		clearMessages();
		replay = null;
		replayError = null;
		try {
			const response = await fetch("/api/formigueiro/step", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ ticks })
			});
			const payload: unknown = await response.json().catch(() => null);
			if (!response.ok) {
				const status = response.status;
				throw new Error(
					status === 409
						? "Os dados de exemplo do Formigueiro não estão carregados. Rode o seed do Formigueiro."
						: status === 503
							? "Formigueiro indisponível no momento. Tente novamente."
							: "Não foi possível avançar os ticks agora."
				);
			}
			const nextTick =
				typeof payload === "object" &&
				payload !== null &&
				typeof (payload as { tick?: unknown }).tick === "number"
					? (payload as { tick: number }).tick
					: null;
			actionNote =
				nextTick !== null
					? `Tick ${nextTick} alcançado · ${ticks} ${ticks === 1 ? "passo executado" : "passos executados"}.`
					: "O formigueiro avançou.";
			await loadFeed();
		} catch (error) {
			actionError =
				error instanceof Error && error.message
					? error.message
					: "Não foi possível avançar os ticks agora.";
		} finally {
			steppingTicks = null;
		}
	}

	async function verifyReplay(): Promise<void> {
		if (replayChecking) {
			return;
		}
		replayChecking = true;
		replayError = null;
		clearMessages();
		try {
			const response = await fetch("/api/formigueiro/replay", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}"
			});
			const payload: unknown = await response.json().catch(() => null);
			if (
				!response.ok ||
				typeof payload !== "object" ||
				payload === null ||
				typeof (payload as { matches?: unknown }).matches !== "boolean" ||
				!Array.isArray((payload as { expected?: unknown }).expected) ||
				!Array.isArray((payload as { actual?: unknown }).actual)
			) {
				throw new Error("Resposta inesperada ao verificar o replay.");
			}
			replay = payload as ReplayResult;
		} catch (error) {
			replayError =
				error instanceof Error && error.message
					? error.message
					: "Não foi possível verificar o replay agora.";
		} finally {
			replayChecking = false;
		}
	}

	function routeInvolves(route: (typeof ROUTES)[number], residentId: number | null): boolean {
		return residentId !== null && (route.a === residentId || route.b === residentId);
	}

	function feedDescription(event: TownFeedEvent): string {
		if (event.kind === "job") {
			if (event.residentRole === "forager") {
				return `${event.resident} colheu ${event.quantity} ${event.item ?? "sementes"} (+${event.foodDelta} comida).`;
			}
			if (event.residentRole === "builder") {
				return `${event.resident} trabalhou na obra e recebeu ${event.coinsDelta} moedas.`;
			}
			return `${event.resident} intermediou uma troca no mercado e ganhou ${event.coinsDelta} moedas.`;
		}
		const total = (event.quantity ?? 0) * (event.price ?? 0);
		return `${event.resident} vendeu ${event.quantity} ${event.item} para ${event.buyer ?? "outro morador"} por ${formatInteger(total)} moedas (${event.price} cada).`;
	}
</script>

<div class="page">
	<header class="page-head">
		<div>
			<p class="eyebrow">Kyber Toys · Formigueiro</p>
			<h1>Formigueiro</h1>
			<p class="lede">
				Uma vila fictícia avança em ticks determinísticos: moradores trabalham, vendem e
				transferem moedas. O mapa mostra o estado derivado; o feed registra cada evento.
			</p>
		</div>
		<div class="head-actions">
			<StatusBadge status={stream.status} />
		</div>
	</header>

	<section class="command-bar card" aria-label="Controles do formigueiro">
		<div class="command-info">
			<span class="chip mono">seed {seed ?? "—"}</span>
			<span class="chip mono">tick {tick ?? "—"}</span>
			<span class="command-note">Loop determinístico, sem relógio de parede.</span>
		</div>
		<div class="command-actions">
			<button
				type="button"
				class="btn btn-primary"
				disabled={steppingTicks !== null || stream.updates === 0}
				onclick={() => advance(1)}
			>
				{steppingTicks === 1 ? "Avançando…" : "Avançar 1 tick"}
			</button>
			<button
				type="button"
				class="btn"
				disabled={steppingTicks !== null || stream.updates === 0}
				onclick={() => advance(5)}
			>
				{steppingTicks === 5 ? "Avançando…" : "Avançar 5 ticks"}
			</button>
			<button
				type="button"
				class="btn"
				disabled={replayChecking || stream.updates === 0}
				onclick={verifyReplay}
			>
				{replayChecking ? "Conferindo…" : "Verificar replay"}
			</button>
		</div>
	</section>

	{#if stream.error}
		<div class="banner" role="alert">
			<span>{stream.error}</span>
			<button class="btn" onclick={() => stream.retryNow()}>Tentar agora</button>
		</div>
	{/if}
	{#if actionError}
		<div class="banner" role="alert"><span>{actionError}</span></div>
	{/if}
	{#if actionNote}
		<div class="banner info" role="status"><span>{actionNote}</span></div>
	{/if}
	{#if replayError}
		<div class="banner" role="alert"><span>{replayError}</span></div>
	{/if}
	{#if replay}
		<div class="banner" class:mismatch={!replay.matches} class:info={replay.matches} role="status">
			<span>
				{#if replay.matches}
					Replay confere: seed {replay.seed} · {replay.ticks} ticks desde o seed · saldos finais
					idênticos aos do banco.
				{:else}
					Replay divergiu: o estado atual não corresponde ao seed {replay.seed} com {replay.ticks}
					ticks.
				{/if}
			</span>
		</div>
	{/if}

	<div class="stage-grid">
		<div class="main-column">
			<section class="stats card" aria-label="Estado derivado do formigueiro">
				<div>
					<small>População</small>
					<strong>{population}</strong>
				</div>
				<div>
					<small>Comida em estoque</small>
					<strong>{formatInteger(totalFood)}</strong>
				</div>
				<div>
					<small>Moedas em circulação</small>
					<strong>{formatInteger(totalCoins)}</strong>
				</div>
				<div>
					<small>Tick atual</small>
					<strong>{tick ?? "—"}</strong>
				</div>
			</section>

			<section class="stage-card card" aria-labelledby="stage-title">
				<div class="panel-head">
					<div>
						<h2 id="stage-title">Praça da colônia</h2>
						<p>Rotas de troca entre moradores · estado derivado por joins e agregações</p>
					</div>
					<span class="panel-note">
						{selected ? `Inspecionando ${selected.name}` : "Clique em um morador"}
					</span>
				</div>
				<div class="stage-wrap">
					{#if rows.length === 0}
						<div class="stage-empty">
							{stream.updates === 0
								? "Conectando ao Formigueiro…"
								: "Nenhum morador visível. Rode o seed do Formigueiro para carregar os dados de exemplo."}
						</div>
					{:else}
						<div class="stage">
							<svg class="routes" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
								{#each ROUTES as route (route.key)}
									{@const dimmed = selectedResidentId !== null && !routeInvolves(route, selectedResidentId)}
									<path d={route.d} class="route-base" class:dimmed />
									<path
										d={route.d}
										class="route-active"
										class:active={activeRoutes.has(route.key)}
										class:dimmed
									/>
								{/each}
							</svg>
							<div class="stage-legend">
								<span><i class="legend-line active"></i>Rota com troca recente</span>
								<span><i class="legend-line base"></i>Estrada</span>
							</div>
							{#each NODES as node (node.id)}
								{@const row = rows.find((item) => item.id === node.id)}
								{#if row}
									<button
										type="button"
										class="node role-{row.role}"
										class:selected={selectedResidentId === row.id}
										class:dimmed={selectedResidentId !== null && selectedResidentId !== row.id}
										style={`left: ${node.left}%; top: ${node.top}%`}
										aria-pressed={selectedResidentId === row.id}
										aria-label={`${row.name}, ${ROLE_LABEL[row.role]}, ${row.food} de comida, ${row.coins} moedas${selectedResidentId === row.id ? ", selecionado" : ""}`}
										onclick={() => toggleResident(row.id)}
									>
										<span class="node-avatar" aria-hidden="true">{row.name.slice(0, 1)}</span>
										<span class="node-info">
											<strong>{row.name}</strong>
											<small>{ROLE_LABEL[row.role]}</small>
											<span class="node-stats">
												<span>Comida <b>{formatInteger(row.food)}</b></span>
												<span>Moedas <b>{formatInteger(row.coins)}</b></span>
											</span>
										</span>
									</button>
								{/if}
							{/each}
							<div class="stage-summary">
								<span>{formatInteger(totalTrades)} vendas registradas</span>
								<span>volume de {formatInteger(totalVolume)} moedas</span>
							</div>
						</div>
					{/if}
				</div>
			</section>
		</div>

		<aside class="rail">
			<section class="inspector card" aria-labelledby="inspector-title">
				<div class="panel-head">
					<h2 id="inspector-title">Inspetor</h2>
					<span class="panel-note">{selected ? `Tick ${selected.tick}` : "Estado derivado"}</span>
				</div>
				{#if selected}
					<div class="inspector-body">
						<div class="resident-head">
							<span class="node-avatar role-{selected.role}" aria-hidden="true">{selected.name.slice(0, 1)}</span>
							<div>
								<strong>{selected.name}</strong>
								<small>{ROLE_LABEL[selected.role]} · tick {selected.tick}</small>
							</div>
						</div>
						<dl class="facts">
							<div>
								<dt>Comida</dt>
								<dd>{formatInteger(selected.food)}</dd>
							</div>
							<div>
								<dt>Moedas</dt>
								<dd>{formatInteger(selected.coins)}</dd>
							</div>
							<div>
								<dt>Vendas registradas</dt>
								<dd>{formatInteger(selected.trades)}</dd>
							</div>
							<div>
								<dt>Unidades vendidas</dt>
								<dd>{formatInteger(selected.traded)}</dd>
							</div>
							<div>
								<dt>Receita das vendas</dt>
								<dd>{formatInteger(selected.volume)} moedas</dd>
							</div>
						</dl>
						<button type="button" class="btn btn-quiet clear-selection" onclick={() => (selectedResidentId = null)}>
							Ver todos os moradores
						</button>
						<p class="rail-note">
							O inspetor lê o estado derivado; o feed ao lado consulta a tabela de eventos
							append-only.
						</p>
					</div>
				{:else}
					<div class="empty-inspector">
						<p>Clique em um morador no mapa para filtrar as rotas e acompanhar os eventos dele.</p>
						<p class="sub">
							Amber colhe sementes, Bark trabalha na obra e Cinder intermedeia o mercado.
						</p>
					</div>
				{/if}
			</section>

			<section class="feed-card card" aria-labelledby="feed-title">
				<div class="panel-head">
					<h2 id="feed-title">Feed de eventos</h2>
					<span class="panel-note">
						{#if selected}
							Filtrado: {selected.name}
						{:else}
							{feedLoading ? "Atualizando…" : "Todos os moradores"}
						{/if}
					</span>
				</div>
				{#if feedError}
					<p class="rail-error" role="alert">
						{feedError}
						<button class="btn btn-quiet" onclick={() => loadFeed()}>Tentar</button>
					</p>
				{/if}
				{#if selectedFeed.length === 0}
					<div class="empty-inspector"><p>Nenhum evento para exibir.</p></div>
				{:else}
					<ol class="feed-list" aria-label="Eventos do formigueiro">
						{#each selectedFeed as event (event.id)}
							<li class:highlight={selected !== null}>
								<div class="feed-top">
									<span class="tick-badge mono">T{event.tick}</span>
									<span class="kind-badge" class:trade={event.kind === "trade"}>
										{event.kind === "job" ? "Trabalho" : "Troca"}
									</span>
									<span class="feed-id">#{event.id}</span>
								</div>
								<p class="feed-text">{feedDescription(event)}</p>
								{#if event.kind === "trade"}
									<div class="feed-meta">
										<span>{event.resident} → {event.buyer}</span>
										<span>+{formatInteger(event.coinsDelta)} moedas</span>
									</div>
								{/if}
							</li>
						{/each}
					</ol>
				{/if}
				<p class="feed-note">
					Tabela <code>toys_formigueiro.events</code> separada do estado derivado; o feed é
					recarregado quando um tick chega pelo Kyber.
				</p>
			</section>
		</aside>
	</div>

	<details class="sql-panel">
		<summary>
			<span>Consulta SQL do estado derivado</span>
			<small>{rows.length} moradores · tick {tick ?? "—"} · PostgreSQL 19 · Kyber</small>
		</summary>
		<pre>SELECT w.tick,
       w.seed,
       r.id,
       r.name,
       r.role,
       r.food,
       r.coins,
       count(t.id)::int AS trades,
       coalesce(sum(t.quantity), 0)::int AS traded,
       coalesce(sum(t.quantity * t.price), 0)::int AS volume
FROM toys_formigueiro.world w
CROSS JOIN toys_formigueiro.residents r
LEFT JOIN toys_formigueiro.trades t ON t.resident_id = r.id
GROUP BY w.tick, w.seed, r.id
ORDER BY r.id;

-- O feed vem de outra consulta: eventos append-only em toys_formigueiro.events.
-- Cada POST /api/formigueiro/step avança 1..10 ticks na mesma transação.</pre>
	</details>
</div>

<style>
	.page {
		width: min(1240px, 94%);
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
		max-width: 760px;
		margin-bottom: 0;
		color: var(--sub);
		font-size: 14px;
	}

	.head-actions {
		display: flex;
		align-items: center;
		gap: 12px;
		padding-top: 5px;
	}

	.command-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 10px 18px;
		padding: 10px 12px;
		margin-bottom: 10px;
	}

	.command-info {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px 8px;
	}

	.chip {
		padding: 2px 7px;
		border: 1px solid var(--line-strong);
		border-radius: 5px;
		background: var(--soft);
		color: var(--text);
		font-size: 12px;
		white-space: nowrap;
	}

	.command-note {
		color: var(--sub);
		font-size: 12px;
	}

	.command-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
	}

	.stage-grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 352px;
		gap: 12px;
		align-items: start;
	}

	.main-column {
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-width: 0;
	}

	.stats {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
	}

	.stats div {
		padding: 12px 15px;
		border-right: 1px solid var(--line);
	}

	.stats div:last-child {
		border-right: 0;
	}

	.stats small {
		display: block;
		margin-bottom: 2px;
		color: var(--sub);
		font-size: 11px;
	}

	.stats strong {
		display: block;
		font-size: 21px;
		font-weight: 600;
		letter-spacing: -0.5px;
	}

	.panel-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 11px 14px;
		border-bottom: 1px solid var(--line);
	}

	.panel-head h2 {
		margin: 0;
		font-size: 14px;
		letter-spacing: -0.2px;
	}

	.stage-card .panel-head {
		align-items: flex-start;
		flex-wrap: wrap;
	}

	.stage-card .panel-head p {
		margin: 2px 0 0;
		color: var(--sub);
		font-size: 11px;
	}

	.panel-note {
		color: var(--sub);
		font-size: 11px;
		text-align: right;
	}

	.stage-wrap {
		padding: 10px;
	}

	.stage-empty {
		display: grid;
		place-items: center;
		min-height: 330px;
		padding: 16px;
		color: var(--sub);
		font-size: 13px;
		text-align: center;
	}

	.stage {
		position: relative;
		height: clamp(330px, 33vw, 440px);
		overflow: hidden;
		border: 1px solid var(--line);
		border-radius: 7px;
		background:
			radial-gradient(ellipse at 22% 18%, rgba(67, 217, 172, 0.1), transparent 34%),
			radial-gradient(ellipse at 82% 24%, rgba(117, 171, 255, 0.11), transparent 34%),
			radial-gradient(ellipse at 50% 88%, rgba(255, 194, 100, 0.1), transparent 38%),
			repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.018) 0 1px, transparent 1px 28px),
			repeating-linear-gradient(90deg, rgba(255, 255, 255, 0.018) 0 1px, transparent 1px 28px),
			#11151b;
	}

	.routes {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
	}

	.route-base,
	.route-active {
		fill: none;
		vector-effect: non-scaling-stroke;
		transition:
			opacity 0.18s ease,
			stroke 0.18s ease;
	}

	.route-base {
		stroke: #3a4250;
		stroke-width: 1.5;
		stroke-dasharray: 3 5;
	}

	.route-base.dimmed {
		opacity: 0.2;
	}

	.route-active {
		stroke: #ffc264;
		stroke-width: 2.5;
		stroke-linecap: round;
		opacity: 0;
	}

	.route-active.active {
		opacity: 0.85;
		stroke-dasharray: 7 16;
		animation: route-flow 2.4s linear infinite;
	}

	.route-active.active.dimmed {
		opacity: 0;
		animation: none;
	}

	@keyframes route-flow {
		to {
			stroke-dashoffset: -46;
		}
	}

	.stage-legend {
		position: absolute;
		left: 12px;
		bottom: 11px;
		z-index: 2;
		display: flex;
		flex-wrap: wrap;
		gap: 4px 11px;
		padding: 4px 7px;
		border: 1px solid var(--line);
		border-radius: 5px;
		background: rgba(16, 18, 22, 0.78);
		color: var(--sub);
		font-size: 10px;
	}

	.stage-legend span {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		white-space: nowrap;
	}

	.legend-line {
		display: inline-block;
		width: 16px;
		height: 0;
		border-top: 2px dashed #3a4250;
	}

	.legend-line.active {
		border-top-color: #ffc264;
	}

	.node {
		position: absolute;
		z-index: 3;
		display: flex;
		align-items: flex-start;
		gap: 8px;
		width: 148px;
		padding: 9px 10px;
		transform: translate(-50%, -50%);
		border: 1px solid var(--accent);
		border-radius: 8px;
		background: rgba(23, 26, 32, 0.94);
		box-shadow: 0 5px 16px rgba(0, 0, 0, 0.28);
		color: var(--text);
		text-align: left;
		transition:
			opacity 0.16s ease,
			transform 0.12s ease,
			border-color 0.12s ease;
	}

	.node:hover {
		transform: translate(-50%, -50%) translateY(-1px);
		border-color: var(--accent);
	}

	.node:focus-visible {
		outline: 2px solid #ffffff;
		outline-offset: 2px;
	}

	.node.selected {
		outline: 2px solid #ffffff;
		outline-offset: 2px;
		box-shadow: 0 6px 20px rgba(0, 0, 0, 0.44);
	}

	.node.dimmed {
		opacity: 0.28;
	}

	.node.dimmed:hover {
		opacity: 0.85;
	}

	.role-forager {
		--accent: #ffc264;
	}

	.role-builder {
		--accent: #75abff;
	}

	.role-trader {
		--accent: #43d9ac;
	}

	.node-avatar {
		display: inline-grid;
		place-items: center;
		width: 27px;
		height: 27px;
		flex: 0 0 27px;
		border: 1px solid var(--accent);
		border-radius: 50%;
		background: #101216;
		color: var(--accent);
		font-size: 12px;
		font-weight: 700;
	}

	.node-info {
		display: flex;
		flex-direction: column;
		min-width: 0;
		flex: 1;
	}

	.node-info strong {
		font-size: 13px;
		line-height: 1.25;
	}

	.node-info small {
		color: var(--sub);
		font-size: 10px;
		line-height: 1.35;
	}

	.node-stats {
		display: flex;
		flex-direction: column;
		gap: 1px;
		margin-top: 3px;
		color: var(--sub);
		font-size: 10px;
		line-height: 1.35;
	}

	.node-stats b {
		color: var(--text);
		font: 600 10px var(--mono);
	}

	.stage-summary {
		position: absolute;
		right: 10px;
		top: 9px;
		z-index: 2;
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 1px;
		color: var(--sub);
		font: 10px var(--mono);
		text-align: right;
	}

	.rail {
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-width: 0;
	}

	.inspector-body {
		padding: 13px 14px 14px;
	}

	.resident-head {
		display: flex;
		align-items: center;
		gap: 10px;
		margin-bottom: 11px;
	}

	.resident-head .node-avatar {
		width: 34px;
		height: 34px;
		flex-basis: 34px;
		font-size: 14px;
	}

	.resident-head strong {
		display: block;
		font-size: 15px;
		line-height: 1.25;
	}

	.resident-head small {
		display: block;
		color: var(--sub);
		font-size: 12px;
	}

	.facts {
		margin: 0 0 11px;
		border-top: 1px solid var(--line);
	}

	.facts div {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
		padding: 7px 0;
		border-bottom: 1px solid var(--line);
	}

	.facts dt {
		color: var(--sub);
		font-size: 12px;
	}

	.facts dd {
		margin: 0;
		font-size: 12px;
		font-weight: 600;
		text-align: right;
	}

	.clear-selection {
		width: 100%;
		margin-bottom: 9px;
	}

	.rail-note {
		margin: 0;
		color: var(--faint);
		font-size: 11px;
		line-height: 1.45;
	}

	.empty-inspector {
		padding: 14px;
	}

	.empty-inspector p {
		margin: 0 0 8px;
		font-size: 13px;
		line-height: 1.5;
	}

	.empty-inspector p:last-child {
		margin-bottom: 0;
	}

	.rail-error {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin: 0;
		padding: 10px 14px;
		border-bottom: 1px solid var(--line);
		color: var(--warn);
		font-size: 12px;
	}

	.feed-card {
		display: flex;
		flex-direction: column;
		min-height: 0;
	}

	.feed-list {
		display: flex;
		flex-direction: column;
		gap: 0;
		max-height: 455px;
		margin: 0;
		padding: 0;
		overflow-y: auto;
		list-style: none;
		scrollbar-color: var(--line-strong) transparent;
	}

	.feed-list li {
		padding: 10px 14px;
		border-bottom: 1px solid var(--line);
	}

	.feed-list li:last-child {
		border-bottom: 0;
	}

	.feed-top {
		display: flex;
		align-items: center;
		gap: 7px;
		margin-bottom: 4px;
	}

	.tick-badge {
		padding: 1px 5px;
		border: 1px solid var(--line-strong);
		border-radius: 4px;
		color: var(--blue);
		font-size: 10px;
	}

	.kind-badge {
		padding: 1px 6px;
		border: 1px solid #5b4a2d;
		border-radius: 99px;
		background: #2a2112;
		color: #ffd898;
		font-size: 10px;
		font-weight: 600;
	}

	.kind-badge.trade {
		border-color: #2f5e72;
		background: #142830;
		color: #9cdcf0;
	}

	.feed-id {
		margin-left: auto;
		color: var(--faint);
		font: 10px var(--mono);
	}

	.feed-text {
		margin: 0;
		font-size: 12px;
		line-height: 1.45;
	}

	.feed-meta {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		margin-top: 4px;
		color: var(--sub);
		font: 10px var(--mono);
	}

	.feed-note {
		margin: 0;
		padding: 9px 14px 11px;
		border-top: 1px solid var(--line);
		color: var(--faint);
		font-size: 11px;
		line-height: 1.45;
	}

	.feed-note code {
		font: 10px var(--mono);
	}

	.banner.mismatch {
		border-color: #7d3f4a;
		background: #2a171b;
		color: #ffb3bd;
	}

	@media (max-width: 980px) {
		.stage-grid {
			grid-template-columns: minmax(0, 1fr) 310px;
		}

		.node {
			width: 132px;
			padding: 8px;
		}
	}

	@media (max-width: 820px) {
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

		.stage-grid {
			grid-template-columns: 1fr;
		}

		.rail {
			display: grid;
			grid-template-columns: 1fr 1fr;
			align-items: start;
		}

		.feed-list {
			max-height: 420px;
		}
	}

	@media (max-width: 620px) {
		.command-bar {
			padding: 8px 10px;
		}

		.command-info {
			width: 100%;
		}

		.command-note {
			width: 100%;
			font-size: 11px;
		}

		.command-actions {
			width: 100%;
		}

		.command-actions .btn {
			flex: 1;
			padding: 8px 8px;
			font-size: 12px;
		}

		.stats {
			grid-template-columns: 1fr 1fr;
		}

		.stats div:nth-child(2) {
			border-right: 0;
		}

		.stats div:nth-child(-n + 2) {
			border-bottom: 1px solid var(--line);
		}

		.stats div {
			padding: 9px 12px;
		}

		.stats strong {
			font-size: 19px;
		}

		.stage {
			height: 420px;
		}

		.node {
			width: 116px;
			padding: 7px;
			gap: 5px;
		}

		.node-avatar {
			width: 23px;
			height: 23px;
			flex-basis: 23px;
			font-size: 10px;
		}

		.node-info strong {
			font-size: 12px;
		}

		.node-info small {
			font-size: 9px;
		}

		.node-stats {
			font-size: 9px;
		}

		.node-stats b {
			font-size: 9px;
		}

		.stage-summary {
			font-size: 9px;
			right: 8px;
			top: 7px;
		}

		.stage-legend {
			left: 8px;
			bottom: 8px;
			font-size: 9px;
			gap: 3px 8px;
		}

		.stage-wrap {
			padding: 7px;
		}

		.rail {
			display: flex;
		}

		.feed-list {
			max-height: 390px;
		}

		.sql-panel summary small {
			display: none;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.route-active.active {
			animation: none;
		}
	}
</style>
