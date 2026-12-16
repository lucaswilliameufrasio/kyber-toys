<svelte:head>
	<title>Radar · Kyber Toys</title>
</svelte:head>

<script lang="ts">
	import StatusBadge from "../../lib/components/StatusBadge.svelte";
	import { formatBRL, formatInteger } from "../../lib/format.ts";
	import { LiveResource } from "../../lib/live.svelte.ts";
	import type { RadarRow } from "../../lib/types.ts";

	const stream = new LiveResource<RadarRow>("radar");

	$effect(() => {
		stream.connect();
		return () => stream.disconnect();
	});

	let selectedPath = $state<string | null>(null);
	let stepping = $state(false);
	let stepError = $state<string | null>(null);
	let stepNote = $state<string | null>(null);

	const sorted = $derived([...stream.rows].sort((a, b) => a.path.localeCompare(b.path)));
	const selected = $derived(
		sorted.find((row) => row.path === selectedPath) ??
			sorted.find((row) => row.conflicts > 0) ??
			sorted[0] ??
			null
	);
	const agents = $derived(Array.from(new Set(sorted.flatMap((row) => row.agents))).sort());
	const conflicts = $derived(sorted.filter((row) => row.conflicts > 0));
	const totals = $derived({
		files: sorted.length,
		conflicts: conflicts.length,
		tokens: sorted.reduce((sum, row) => sum + row.tokens, 0),
		cost: sorted.reduce((sum, row) => sum + row.cost_cents, 0)
	});
	const rowStyle = $derived(
		`grid-template-columns: 88px repeat(${Math.max(1, sorted.length)}, minmax(0, 1fr)); min-width: ${Math.max(540, 88 + sorted.length * 86)}px`
	);

	function basename(path: string): string {
		return path.split("/").at(-1) ?? path;
	}

	function showConflict(): void {
		const first = conflicts[0];
		if (first) {
			selectedPath = first.path;
		}
	}

	async function moveLin(): Promise<void> {
		if (stepping) {
			return;
		}
		stepping = true;
		stepError = null;
		stepNote = null;
		try {
			const response = await fetch("/api/radar/step", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}"
			});
			const payload: unknown = await response.json().catch(() => null);
			if (!response.ok) {
				const message =
					typeof payload === "object" &&
					payload !== null &&
					typeof (payload as { error?: unknown }).error === "string"
						? (payload as { error: string }).error
						: "Falha ao movimentar Lin.";
				throw new Error(message);
			}
			stepNote = "Lin mudou de arquivo e avançou os contadores.";
		} catch (error) {
			const raw = error instanceof Error ? error.message : "";
			stepError = /Seed Radar/i.test(raw)
				? "Os dados de exemplo do Radar não estão carregados. Rode o seed do Radar."
				: "Não foi possível movimentar Lin agora.";
		} finally {
			stepping = false;
		}
	}
</script>

<div class="page">
	<div class="page-head">
		<div>
			<p class="eyebrow">Kyber Toys · Radar</p>
			<h1>Radar</h1>
			<p class="lede">Veja onde os agentes estão trabalhando e onde duas sessões disputam o mesmo arquivo.</p>
		</div>
		<div class="head-actions">
			<StatusBadge status={stream.status} />
			<button class="btn" onclick={moveLin} disabled={stepping || stream.updates === 0}>
				{stepping ? "Movendo…" : "Mover Lin"}
			</button>
		</div>
	</div>

	{#if stream.error}
		<div class="banner" role="alert">
			<span>{stream.error}</span>
			<button class="btn" onclick={() => stream.retryNow()}>Tentar agora</button>
		</div>
	{/if}
	{#if stepError}
		<div class="banner" role="alert">
			<span>{stepError}</span>
		</div>
	{/if}
	{#if stepNote}
		<div class="banner info" role="status">{stepNote}</div>
	{/if}

	<section class="hero card" aria-labelledby="radar-board-title">
		<div class="hero-top">
			<div>
				<h2 id="radar-board-title">Onde os agentes estão?</h2>
				<p class="hero-sub">Cada coluna é um arquivo; os blocos mostram quem está editando.</p>
			</div>
			<div class="hero-actions">
				<span class="legend"><i class="dot normal"></i>Edição</span>
				<span class="legend"><i class="dot hot"></i>Conflito</span>
				<button class="btn" onclick={showConflict} disabled={conflicts.length === 0}>Ver conflito</button>
			</div>
		</div>

		{#if sorted.length === 0}
			<div class="empty-state">
				{#if stream.updates === 0}
					Conectando ao Radar…
				{:else if !stream.error}
					Nenhum arquivo em edição. Rode o seed do Radar para carregar os dados de exemplo.
				{:else}
					Sem dados para exibir.
				{/if}
			</div>
		{:else}
			<p class="scroll-hint">Deslize para ver todos os arquivos →</p>
			<div class="timeline-scroll">
				<div class="lanes">
					{#each agents as agent (agent)}
						<div class="lane-row" style={rowStyle}>
							<div class="agent">
								<span class="avatar" aria-hidden="true">{agent.slice(0, 1)}</span>
								<span>{agent}</span>
							</div>
							{#each sorted as row (row.path)}
								{@const claimed = row.agents.includes(agent)}
								<div class="slot-cell">
									{#if claimed}
										<button
											class="slot"
											class:hot={row.conflicts > 0}
											class:picked={selected?.path === row.path}
											aria-pressed={selected?.path === row.path}
											aria-label={`${agent}, ${row.path}${row.conflicts > 0 ? ", conflito" : ""}`}
											title={`${agent} · ${row.path}`}
											onclick={() => (selectedPath = row.path)}
										>
											<span class="slot-name">{basename(row.path)}</span>
											{#if row.conflicts > 0}
												<span class="conflict-mark" aria-hidden="true">!</span>
											{/if}
										</button>
									{:else}
										<span class="slot-empty" aria-hidden="true">·</span>
									{/if}
								</div>
							{/each}
						</div>
					{/each}
				</div>
			</div>

			{#if selected}
				<div class="readout" aria-live="polite">
					<div class="readout-main">
						<span class="filepath mono">{selected.path}</span>
						<span class={selected.conflicts > 0 ? "warn" : "up"}>
							{selected.conflicts > 0 ? "Conflito ativo" : "Edição individual"}
						</span>
					</div>
					<div class="readout-meta">
						<span>{selected.agents.join(", ")}</span>
						<span>{formatInteger(selected.tokens)} tokens</span>
						<b>{formatBRL(selected.cost_cents)}</b>
					</div>
				</div>
			{/if}
		{/if}
	</section>

	<div class="lower-grid">
		<section class="panel card" aria-labelledby="radar-conflicts-title">
			<div class="panel-head">
				<h2 id="radar-conflicts-title">Arquivos em conflito</h2>
				<span class="count" class:warn={conflicts.length > 0}>{conflicts.length}</span>
			</div>
			{#if conflicts.length === 0}
				<p class="empty-inline">
					{stream.updates === 0 ? "Aguardando os primeiros dados." : "Nenhum conflito ativo agora."}
				</p>
			{:else}
				<ul class="conflict-list">
					{#each conflicts as row (row.path)}
						<li>
							<button
								class="conflict-row"
								class:picked={selected?.path === row.path}
								onclick={() => (selectedPath = row.path)}
							>
								<span class="filepath mono">{row.path}</span>
								<small>{row.agents.join(" e ")}</small>
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		<section class="panel card" aria-labelledby="radar-summary-title">
			<div class="panel-head">
				<h2 id="radar-summary-title">Resumo da sessão</h2>
				<span class="count">{totals.files} arquivos</span>
			</div>
			<dl class="totals">
				<div>
					<dt>Agentes ativos</dt>
					<dd>{agents.length}</dd>
				</div>
				<div>
					<dt>Conflitos</dt>
					<dd class:warn={totals.conflicts > 0}>{totals.conflicts}</dd>
				</div>
				<div>
					<dt>Tokens</dt>
					<dd>{formatInteger(totals.tokens)}</dd>
				</div>
				<div>
					<dt>Custo da sessão</dt>
					<dd>{formatBRL(totals.cost)}</dd>
				</div>
			</dl>
		</section>
	</div>

	<details class="sql-panel">
		<summary>
			<span>Consulta SQL</span>
			<small>{sorted.length} linhas · PostgreSQL 19 · Kyber</small>
		</summary>
		<pre>SELECT path,
       count(*)::int AS claims,
       (count(*) &gt; 1)::int AS conflicts,
       array_agg(agent ORDER BY agent) AS agents,
       sum(tokens)::int AS tokens,
       sum(cost_cents)::int AS cost_cents
FROM toys_radar.claims
GROUP BY path
ORDER BY claims DESC, tokens DESC, path;</pre>
	</details>
</div>

<style>
	.page {
		width: min(1120px, 92%);
		margin: 0 auto;
		padding: 24px 0 8px;
	}

	.page-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 12px 20px;
		margin-bottom: 20px;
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
		margin-bottom: 0;
		color: var(--sub);
		font-size: 14px;
	}

	.head-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 12px;
		padding-top: 5px;
	}

	.hero-top {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 10px 16px;
		padding: 16px 18px 13px;
		border-bottom: 1px solid var(--line);
	}

	.hero-top h2 {
		margin: 0 0 3px;
		font-size: 17px;
		letter-spacing: -0.3px;
	}

	.hero-sub {
		margin: 0;
		color: var(--sub);
		font-size: 12px;
	}

	.hero-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 10px 13px;
	}

	.legend {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		color: var(--sub);
		font-size: 11px;
	}

	.dot {
		width: 8px;
		height: 8px;
		border-radius: 2px;
	}

	.dot.normal {
		background: #365e92;
	}

	.dot.hot {
		background: #a46b27;
	}

	.scroll-hint {
		display: none;
		margin: 0;
		padding: 9px 13px 0;
		color: var(--faint);
		font-size: 11px;
	}

	.timeline-scroll {
		overflow-x: auto;
		overscroll-behavior-x: contain;
		padding: 4px 18px;
		scrollbar-color: var(--line-strong) transparent;
	}

	.lanes {
		display: flex;
		flex-direction: column;
	}

	.lane-row {
		display: grid;
		align-items: center;
		gap: 8px;
		min-height: 58px;
		padding: 8px 0;
		border-bottom: 1px solid var(--line);
	}

	.lane-row:last-child {
		border-bottom: 0;
	}

	.agent {
		position: sticky;
		left: 0;
		z-index: 1;
		display: flex;
		align-items: center;
		gap: 8px;
		height: 100%;
		padding-right: 6px;
		background: var(--paper);
		font-size: 13px;
		font-weight: 600;
	}

	.avatar {
		display: inline-grid;
		place-items: center;
		width: 26px;
		height: 26px;
		flex: 0 0 26px;
		border-radius: 50%;
		background: var(--selection);
		color: var(--blue);
		font-size: 12px;
		font-weight: 600;
	}

	.slot-cell {
		display: flex;
		align-items: center;
		height: 38px;
		min-width: 0;
	}

	.slot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 4px;
		width: 100%;
		height: 38px;
		min-width: 0;
		padding: 0 8px;
		border: 1px solid #365e92;
		border-radius: 5px;
		background: #183258;
		color: #b3d3ff;
		font-size: 12px;
		font-weight: 500;
		text-align: left;
		transition:
			background 0.12s ease,
			border-color 0.12s ease;
	}

	.slot:hover {
		background: #1d3b66;
	}

	.slot.hot {
		border-color: #a46b27;
		background: #422f17;
		color: #ffcf85;
	}

	.slot.hot:hover {
		background: #4b3519;
	}

	.slot.picked {
		outline: 2px solid var(--text);
		outline-offset: 2px;
	}

	.slot-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.conflict-mark {
		display: inline-grid;
		place-items: center;
		width: 15px;
		height: 15px;
		flex: 0 0 15px;
		border-radius: 50%;
		background: #a46b27;
		color: #1b1307;
		font: 700 10px var(--mono);
	}

	.slot-empty {
		width: 100%;
		color: var(--line-strong);
		text-align: center;
		user-select: none;
	}

	.readout {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 8px 16px;
		padding: 13px 18px;
		border-top: 1px solid var(--line);
		background: var(--soft);
	}

	.readout-main {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 4px 12px;
		min-width: 0;
	}

	.readout .filepath {
		overflow-wrap: anywhere;
	}

	.readout-main span:last-child {
		font-size: 12px;
		font-weight: 600;
	}

	.readout-meta {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 4px 14px;
		color: var(--sub);
		font-size: 12px;
	}

	.readout-meta b {
		color: var(--text);
		font-size: 13px;
		font-weight: 600;
	}

	.filepath {
		font-size: 13px;
		font-weight: 600;
		letter-spacing: -0.15px;
	}

	.lower-grid {
		display: grid;
		grid-template-columns: minmax(0, 1.4fr) minmax(280px, 1fr);
		gap: 16px;
		margin-top: 16px;
	}

	.panel-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 13px 16px;
		border-bottom: 1px solid var(--line);
	}

	.panel-head h2 {
		margin: 0;
		font-size: 14px;
	}

	.count {
		color: var(--sub);
		font-size: 12px;
	}

	.empty-inline {
		margin: 0;
		padding: 18px 16px;
		color: var(--sub);
		font-size: 13px;
	}

	.conflict-list {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.conflict-list li + li {
		border-top: 1px solid var(--line);
	}

	.conflict-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		width: 100%;
		padding: 11px 16px;
		border: 0;
		background: transparent;
		color: var(--text);
		text-align: left;
	}

	.conflict-row:hover,
	.conflict-row.picked {
		background: var(--selection);
	}

	.conflict-row small {
		color: var(--sub);
		font-size: 12px;
		text-align: right;
	}

	.totals {
		display: grid;
		grid-template-columns: 1fr 1fr;
		margin: 0;
	}

	.totals div {
		padding: 14px 16px;
	}

	.totals div:nth-child(odd) {
		border-right: 1px solid var(--line);
	}

	.totals div:nth-child(-n + 2) {
		border-bottom: 1px solid var(--line);
	}

	.totals dt {
		margin-bottom: 2px;
		color: var(--sub);
		font-size: 11px;
	}

	.totals dd {
		margin: 0;
		font-size: 19px;
		font-weight: 600;
		letter-spacing: -0.4px;
		white-space: nowrap;
	}

	@media (max-width: 760px) {
		.page {
			width: 94%;
			padding-top: 18px;
		}

		.page-head {
			margin-bottom: 15px;
		}

		.head-actions {
			padding-top: 0;
		}

		.hero-top {
			padding: 13px 13px 11px;
		}

		.scroll-hint {
			display: block;
		}

		.timeline-scroll {
			padding: 4px 13px;
		}

		.readout {
			padding: 11px 13px;
		}

		.lower-grid {
			grid-template-columns: 1fr;
		}

		.sql-panel summary {
			padding: 12px 13px;
		}

		.sql-panel summary small {
			display: none;
		}

		.sql-panel pre {
			padding: 14px 13px;
			font-size: 12px;
		}
	}

	@media (max-width: 390px) {
		.slot {
			padding: 0 5px;
			font-size: 11px;
		}

		.legend {
			font-size: 10px;
		}

		.lane-row {
			gap: 5px;
		}
	}
</style>
