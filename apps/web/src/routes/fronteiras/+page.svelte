<svelte:head>
	<title>Fronteiras · Kyber Toys</title>
</svelte:head>

<script lang="ts">
	import { untrack } from "svelte";
	import StatusBadge from "../../lib/components/StatusBadge.svelte";
	import { formatInteger } from "../../lib/format.ts";
	import { LiveResource } from "../../lib/live.svelte.ts";
	import type {
		FrontierOwner,
		FrontierRankingRow,
		FrontierRole,
		FrontierTerrain,
		FrontierTileRow
	} from "../../lib/types.ts";

	const ROLE_ORDER: readonly FrontierRole[] = ["north", "south", "east"];
	const ROLE_LABEL: Record<FrontierRole, string> = {
		north: "Norte",
		south: "Sul",
		east: "Leste"
	};
	const OWNER_LABEL: Record<FrontierOwner, string> = {
		...ROLE_LABEL,
		neutral: "Neutro"
	};
	const TERRAIN_LABEL: Record<FrontierTerrain, string> = {
		forest: "Floresta",
		field: "Campos",
		hill: "Colina",
		water: "Água"
	};
	const VIEWPORTS = [
		{ id: "all", label: "Mapa completo", xMin: 0, yMin: 0, xMax: 6, yMax: 4 },
		{ id: "center", label: "Fronteira central", xMin: 1, yMin: 1, xMax: 5, yMax: 3 }
	] as const;
	type ViewportId = (typeof VIEWPORTS)[number]["id"];

	function endpointFor(nextRole: FrontierRole, nextViewport: ViewportId): string {
		const viewport = VIEWPORTS.find((item) => item.id === nextViewport) ?? VIEWPORTS[0];
		return `fronteiras?role=${nextRole}&xMin=${viewport.xMin}&yMin=${viewport.yMin}&xMax=${viewport.xMax}&yMax=${viewport.yMax}`;
	}

	let rankingTimer: ReturnType<typeof setTimeout> | undefined;
	const stream = new LiveResource<FrontierTileRow>(endpointFor("north", "all"), () => {
		scheduleRankingRefresh();
	});

	let role = $state<FrontierRole>("north");
	let viewportId = $state<ViewportId>("all");
	let selectedCoord = $state<string | null>(null);
	let expanding = $state(false);
	let actionError = $state<string | null>(null);
	let actionNote = $state<string | null>(null);
	let ranking = $state<FrontierRankingRow[]>([]);
	let rankingError = $state<string | null>(null);
	let rankingLoading = $state(false);

	const endpoint = $derived(endpointFor(role, viewportId));
	const activeViewport = $derived(
		VIEWPORTS.find((item) => item.id === viewportId) ?? VIEWPORTS[0]
	);
	const rows = $derived(stream.rows);
	const cols = $derived(activeViewport.xMax - activeViewport.xMin + 1);
	const totalCells = $derived(
		(activeViewport.xMax - activeViewport.xMin + 1) *
			(activeViewport.yMax - activeViewport.yMin + 1)
	);
	const hiddenCount = $derived(Math.max(0, totalCells - rows.length));
	const selected = $derived(
		rows.find((row) => `${row.x},${row.y}` === selectedCoord) ?? null
	);
	const legal = $derived(selected ? isLegal(selected) : false);
	const maxRanking = $derived(Math.max(1, ...ranking.map((item) => item.tiles)));
	const missingFixture = $derived(
		stream.updates > 0 && rows.length === 0 && !stream.error && !rankingError
	);

	$effect(() => {
		stream.connect();
		return () => stream.disconnect();
	});

	$effect(() => {
		const next = endpoint;
		untrack(() => stream.setEndpoint(next));
	});

	$effect(() => {
		untrack(() => {
			void loadRanking();
		});
		return () => {
			if (rankingTimer !== undefined) {
				clearTimeout(rankingTimer);
				rankingTimer = undefined;
			}
		};
	});

	const gridCells = $derived.by(() => {
		const viewport = activeViewport;
		const byCoord = new Map(rows.map((row) => [`${row.x},${row.y}`, row]));
		const cells: Array<{ key: string; x: number; y: number; row: FrontierTileRow | null }> = [];
		for (let y = viewport.yMin; y <= viewport.yMax; y += 1) {
			for (let x = viewport.xMin; x <= viewport.xMax; x += 1) {
				const key = `${x},${y}`;
				cells.push({ key, x, y, row: byCoord.get(key) ?? null });
			}
		}
		return cells;
	});

	function isLegal(row: FrontierTileRow): boolean {
		if (row.owner !== "neutral" || row.terrain === "water") {
			return false;
		}
		return rows.some(
			(neighbor) =>
				neighbor.owner === role &&
				Math.abs(neighbor.x - row.x) + Math.abs(neighbor.y - row.y) === 1
		);
	}

	function scheduleRankingRefresh(): void {
		if (rankingTimer !== undefined) {
			clearTimeout(rankingTimer);
		}
		rankingTimer = setTimeout(() => {
			rankingTimer = undefined;
			void loadRanking();
		}, 80);
	}

	async function loadRanking(): Promise<void> {
		rankingLoading = true;
		try {
			const response = await fetch("/api/fronteiras/ranking", {
				headers: { accept: "application/json" }
			});
			const payload: unknown = await response.json().catch(() => null);
			if (
				!response.ok ||
				typeof payload !== "object" ||
				payload === null ||
				!Array.isArray((payload as { ranking?: unknown }).ranking)
			) {
				throw new Error("Ranking unavailable");
			}
			ranking = (payload as { ranking: FrontierRankingRow[] }).ranking;
			rankingError = null;
		} catch {
			rankingError = "Não foi possível carregar a classificação.";
		} finally {
			rankingLoading = false;
		}
	}

	function clearAction(): void {
		actionError = null;
		actionNote = null;
	}

	function setRole(next: FrontierRole): void {
		if (next === role) {
			return;
		}
		role = next;
		selectedCoord = null;
		clearAction();
	}

	function setViewport(next: ViewportId): void {
		if (next === viewportId) {
			return;
		}
		viewportId = next;
		selectedCoord = null;
		clearAction();
	}

	function selectTile(row: FrontierTileRow): void {
		selectedCoord = `${row.x},${row.y}`;
		clearAction();
	}

	function describeExpandError(status: number, message: string): string {
		if (status === 409) {
			return "Esse tile não está mais disponível: já foi ocupado ou não é vizinho do teu território.";
		}
		if (status === 400) {
			return "Coordenada ou papel inválido.";
		}
		if (status === 503) {
			return "Fronteiras indisponível no momento. Tente novamente.";
		}
		return message || "Não foi possível expandir agora.";
	}

	async function expand(): Promise<void> {
		const tile = selected;
		if (!tile || expanding || !legal) {
			return;
		}
		expanding = true;
		clearAction();
		try {
			const response = await fetch("/api/fronteiras/expand", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ role, x: tile.x, y: tile.y })
			});
			const payload: unknown = await response.json().catch(() => null);
			if (!response.ok) {
				const message =
					typeof payload === "object" &&
					payload !== null &&
					typeof (payload as { error?: unknown }).error === "string"
						? (payload as { error: string }).error
						: "";
				throw new Error(describeExpandError(response.status, message));
			}
			actionNote = `(${tile.x}, ${tile.y}) agora pertence a ${ROLE_LABEL[role]}. Mapa e classificação serão atualizados ao vivo.`;
			await loadRanking();
		} catch (error) {
			actionError =
				error instanceof Error && error.message
					? error.message
					: "Não foi possível expandir agora.";
		} finally {
			expanding = false;
		}
	}
</script>

<div class="page">
	<header class="page-head">
		<div>
			<p class="eyebrow">Kyber Toys · Fronteiras</p>
			<h1>Fronteiras</h1>
			<p class="lede">
				Expanda apenas para tiles neutros vizinhos do teu território. Cada papel vê o próprio
				domínio e a fronteira ao redor; o resto permanece oculto.
			</p>
		</div>
		<div class="head-actions">
			<StatusBadge status={stream.status} />
		</div>
	</header>

	<section class="command-bar card" aria-label="Controles do mapa">
		<div class="control-group" role="group" aria-label="Papel na partida">
			<span class="control-label">Jogar como</span>
			<div class="role-tabs">
				{#each ROLE_ORDER as option (option)}
					<button
						type="button"
						class:active={role === option}
						aria-pressed={role === option}
						onclick={() => setRole(option)}
					>
						<i class={`owner-dot ${option}`} aria-hidden="true"></i>{ROLE_LABEL[option]}
					</button>
				{/each}
			</div>
		</div>
		<div class="control-group" role="group" aria-label="Viewport do mapa">
			<span class="control-label">Viewport</span>
			<div class="view-tabs">
				{#each VIEWPORTS as option (option.id)}
					<button
						type="button"
						class:active={viewportId === option.id}
						aria-pressed={viewportId === option.id}
						onclick={() => setViewport(option.id)}>{option.label}</button
					>
				{/each}
			</div>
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
	{#if missingFixture}
		<div class="banner info" role="status">
			Nenhum tile visível. Rode o seed de Fronteiras para carregar o mapa de exemplo.
		</div>
	{/if}

	<div class="stage-grid">
		<section class="map-card card" aria-labelledby="map-title">
			<div class="panel-head map-head">
				<div>
					<h2 id="map-title">Mapa das fronteiras</h2>
					<p>
						Visão de {ROLE_LABEL[role]} · {cols} × {activeViewport.yMax - activeViewport.yMin + 1}
						tiles · {rows.length} visíveis{#if hiddenCount > 0}
							· {hiddenCount} ocultos{/if}
					</p>
				</div>
				<div class="map-legend" aria-label="Legenda">
					<span><i class="legend-box legal-legend"></i>Pode expandir</span>
					<span><i class="legend-box selected-legend"></i>Selecionado</span>
					<span><i class="legend-box fog-legend"></i>Oculto</span>
				</div>
			</div>

			<div class="map-body">
				{#if stream.updates === 0 && rows.length === 0 && !stream.error}
					<div class="map-loading">Conectando à visão de {ROLE_LABEL[role]}…</div>
				{:else}
					<div class="map-grid" style={`grid-template-columns: repeat(${cols}, minmax(0, 1fr))`}>
						{#each gridCells as cell (cell.key)}
							{#if cell.row}
								{@const tile = cell.row}
								{@const canClaim = isLegal(tile)}
								<button
									type="button"
									class="tile terrain-{tile.terrain} owner-{tile.owner}"
									class:legal={canClaim}
									class:selected={selectedCoord === cell.key}
									aria-pressed={selectedCoord === cell.key}
									aria-label={`Tile ${tile.x}, ${tile.y}: ${TERRAIN_LABEL[tile.terrain]}, ${OWNER_LABEL[tile.owner]}${canClaim ? ", disponível para expansão" : ""}`}
									title={`(${tile.x}, ${tile.y}) · ${TERRAIN_LABEL[tile.terrain]} · ${OWNER_LABEL[tile.owner]}`}
									onclick={() => selectTile(tile)}
								>
									<span class="terrain-icon" aria-hidden="true">
										{#if tile.terrain === "forest"}
											<svg viewBox="0 0 24 24" fill="currentColor">
												<path d="M12 2 6 11h3l-4 7h5v4h4v-4h5l-4-7h3L12 2Z" />
											</svg>
										{:else if tile.terrain === "field"}
											<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
												<path d="M4 7h16M4 12h16M4 17h16" />
											</svg>
										{:else if tile.terrain === "hill"}
											<svg viewBox="0 0 24 24" fill="currentColor">
												<path d="M2 20 9 8l4 6 3-4 6 10H2Z" />
											</svg>
										{:else}
											<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
												<path d="M2 8c3-3 5 3 8 0s5 3 8 0 4 0 4 0M2 15c3-3 5 3 8 0s5 3 8 0 4 0 4 0" />
											</svg>
										{/if}
									</span>
									<span class="coord" aria-hidden="true">{tile.x},{tile.y}</span>
									{#if tile.owner !== "neutral"}
										<span class="owner-tag owner-{tile.owner}" aria-hidden="true"
											>{OWNER_LABEL[tile.owner].slice(0, 1)}</span
										>
									{/if}
									{#if canClaim}
										<span class="legal-plus" aria-hidden="true">+</span>
									{/if}
								</button>
							{:else}
								<div class="tile fog" role="img" aria-label="Território oculto">
									<span aria-hidden="true">?</span>
								</div>
							{/if}
						{/each}
					</div>
				{/if}
				<p class="map-caption">
					Papel <strong>{ROLE_LABEL[role]}</strong> · a visão inclui o próprio território e tiles
					ortogonalmente vizinhos. O restante vem filtrado por RLS do PostgreSQL.
				</p>
			</div>
		</section>

		<aside class="rail">
			<section class="inspector card" aria-labelledby="inspector-title">
				<div class="panel-head">
					<h2 id="inspector-title">Inspetor</h2>
					<span class="panel-note">{selected ? `(${selected.x}, ${selected.y})` : "Selecione um tile"}</span>
				</div>
				{#if selected}
					<div class="inspector-body">
						<div class="tile-summary">
							<span class="terrain-preview terrain-{selected.terrain} owner-{selected.owner}">
								<span class="terrain-icon" aria-hidden="true">
									{#if selected.terrain === "forest"}
										<svg viewBox="0 0 24 24" fill="currentColor">
											<path d="M12 2 6 11h3l-4 7h5v4h4v-4h5l-4-7h3L12 2Z" />
										</svg>
									{:else if selected.terrain === "field"}
										<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
											<path d="M4 7h16M4 12h16M4 17h16" />
										</svg>
									{:else if selected.terrain === "hill"}
										<svg viewBox="0 0 24 24" fill="currentColor">
											<path d="M2 20 9 8l4 6 3-4 6 10H2Z" />
										</svg>
									{:else}
										<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
											<path d="M2 8c3-3 5 3 8 0s5 3 8 0 4 0 4 0M2 15c3-3 5 3 8 0s5 3 8 0 4 0 4 0" />
										</svg>
									{/if}
								</span>
							</span>
							<div>
								<strong>{TERRAIN_LABEL[selected.terrain]}</strong>
								<small>Coordenada {selected.x}, {selected.y}</small>
							</div>
						</div>
						<dl class="facts">
							<div>
								<dt>Território</dt>
								<dd><i class={`owner-dot ${selected.owner}`} aria-hidden="true"></i>{OWNER_LABEL[selected.owner]}</dd>
							</div>
							<div>
								<dt>Status</dt>
								<dd>
									{#if selected.owner === role}
										Seu território
									{:else if selected.owner === "neutral"}
										{selected.terrain === "water" ? "Água intransponível" : "Território neutro"}
									{:else}
										Território vizinho
									{/if}
								</dd>
							</div>
						</dl>
						{#if legal}
							<p class="inspector-hint">
								Tile neutro vizinho de {ROLE_LABEL[role]}. A expansão é um único UPDATE atômico:
								em uma disputa simultânea, apenas um papel vence.
							</p>
							<button
								type="button"
								class="btn btn-primary expand-btn"
								disabled={expanding}
								onclick={expand}
							>
								{expanding ? "Expandindo…" : `Expandir para (${selected.x}, ${selected.y})`}
							</button>
						{:else if selected.owner === "neutral" && selected.terrain === "water"}
							<p class="inspector-hint">Água não pode ser reivindicada por nenhum papel.</p>
						{:else if selected.owner === "neutral"}
							<p class="inspector-hint">
								Território neutro fora da fronteira atual. Escolha um tile com contorno
								tracejado para expandir.
							</p>
						{:else if selected.owner === role}
							<p class="inspector-hint">Este tile já pertence ao teu território.</p>
						{:else}
							<p class="inspector-hint">
								Pertence a {OWNER_LABEL[selected.owner]}. Novos domínios só ocupam tiles
								neutros vizinhos do próprio território.
							</p>
						{/if}
					</div>
				{:else}
					<div class="empty-inspector">
						<p>Clique em um tile visível para ver terreno, dono e se ele pode ser expandido.</p>
						<p class="sub">
							Tiles com contorno tracejado são vizinhos neutros disponíveis para o papel
							selecionado.
						</p>
					</div>
				{/if}
			</section>

			<section class="ranking card" aria-labelledby="ranking-title">
				<div class="panel-head">
					<h2 id="ranking-title">Classificação</h2>
					<span class="panel-note">{rankingLoading ? "Atualizando…" : "Tiles por dono"}</span>
				</div>
				{#if rankingError}
					<p class="rail-error" role="alert">
						{rankingError}
						<button class="btn btn-quiet" onclick={() => loadRanking()}>Tentar</button>
					</p>
				{:else if ranking.length === 0}
					<div class="empty-inspector"><p>Aguardando a classificação…</p></div>
				{:else}
					<ol class="rank-list">
						{#each ranking as item, index (item.owner)}
							<li class:mine={item.owner === role}>
								<span class="rank-pos">{index + 1}</span>
								<span class="rank-name">
									<i class={`owner-dot ${item.owner}`} aria-hidden="true"></i>
									{OWNER_LABEL[item.owner]}{#if item.owner === role}
										<small>você</small>{/if}
								</span>
								<span class="rank-tiles">{formatInteger(item.tiles)}</span>
								<span class="rank-bar" aria-hidden="true">
									<i
										class={`owner-fill ${item.owner}`}
										style={`width: ${Math.round((item.tiles / maxRanking) * 100)}%`}
									></i>
								</span>
							</li>
						{/each}
					</ol>
					<p class="rail-note">
						Contagens globais; o mapa continua filtrado pelo papel. Água e neutros não formam
						facção.
					</p>
				{/if}
			</section>
		</aside>
	</div>

	<details class="sql-panel">
		<summary>
			<span>Consulta SQL com RLS</span>
			<small>{rows.length} tiles visíveis · papel {ROLE_LABEL[role]} · PostgreSQL 19</small>
		</summary>
		<pre>-- kybersql executa como sql.as com role frontier_{role}
SELECT x, y, owner, terrain
FROM toys_fronteiras.tiles
WHERE x BETWEEN {activeViewport.xMin} AND {activeViewport.xMax}
  AND y BETWEEN {activeViewport.yMin} AND {activeViewport.yMax}
ORDER BY y, x;

-- A policy de SELECT libera:
--   owner = '{role}'
--   OR vizinho ortogonal de um tile de '{role}'
-- As mesmas regras valem para o snapshot e para cada entrega incremental.</pre>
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
		gap: 10px 20px;
		padding: 9px 12px;
		margin-bottom: 10px;
	}

	.control-group {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px 10px;
	}

	.control-label {
		color: var(--sub);
		font-size: 11px;
		white-space: nowrap;
	}

	.role-tabs,
	.view-tabs {
		display: inline-flex;
		gap: 2px;
		padding: 2px;
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--bg);
	}

	.role-tabs button,
	.view-tabs button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 5px 10px;
		border: 0;
		border-radius: 4px;
		background: transparent;
		color: var(--sub);
		font-size: 12px;
		font-weight: 600;
		white-space: nowrap;
	}

	.role-tabs button:hover,
	.view-tabs button:hover {
		color: var(--text);
	}

	.role-tabs button.active,
	.view-tabs button.active {
		background: var(--selection);
		color: var(--blue);
	}

	.owner-dot {
		display: inline-block;
		width: 8px;
		height: 8px;
		flex: 0 0 8px;
		border-radius: 50%;
		background: var(--faint);
	}

	.owner-dot.north {
		background: #75abff;
	}

	.owner-dot.south {
		background: #ff8392;
	}

	.owner-dot.east {
		background: #43d9ac;
	}

	.owner-dot.neutral {
		background: #778398;
	}

	.stage-grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 310px;
		gap: 12px;
		align-items: start;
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

	.map-head {
		align-items: flex-start;
		flex-wrap: wrap;
	}

	.map-head p {
		margin: 2px 0 0;
		color: var(--sub);
		font-size: 11px;
	}

	.panel-note {
		color: var(--sub);
		font-size: 11px;
		text-align: right;
		white-space: nowrap;
	}

	.map-legend {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px 12px;
		color: var(--sub);
		font-size: 10px;
	}

	.map-legend span {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		white-space: nowrap;
	}

	.legend-box {
		display: inline-block;
		width: 11px;
		height: 11px;
		border-radius: 2px;
		border: 1px solid var(--line-strong);
	}

	.legal-legend {
		border: 1.5px dashed #ffd166;
	}

	.selected-legend {
		border: 2px solid var(--text);
	}

	.fog-legend {
		background: #14171c;
		border-style: dashed;
	}

	.map-body {
		padding: 12px;
	}

	.map-loading {
		display: grid;
		place-items: center;
		min-height: 340px;
		color: var(--sub);
		font-size: 13px;
	}

	.map-grid {
		display: grid;
		gap: 5px;
	}

	.tile {
		position: relative;
		isolation: isolate;
		display: block;
		aspect-ratio: 1.18;
		width: 100%;
		min-width: 0;
		overflow: hidden;
		border: 2px solid var(--owner, #778398);
		border-radius: 6px;
		padding: 0;
		color: #f1f4fa;
		background: #1b2430;
		text-align: left;
		transition:
			transform 0.1s ease,
			border-color 0.12s ease;
	}

	button.tile:hover {
		transform: translateY(-1px);
		filter: brightness(1.1);
	}

	.tile::before {
		content: "";
		position: absolute;
		inset: 0;
		z-index: -1;
		background: var(--owner, #778398);
		opacity: 0.12;
		pointer-events: none;
	}

	.tile.terrain-forest {
		background:
			radial-gradient(circle at 22% 36%, rgba(82, 168, 128, 0.34) 0 8%, transparent 9%),
			radial-gradient(circle at 66% 62%, rgba(82, 168, 128, 0.26) 0 10%, transparent 11%),
			linear-gradient(145deg, #10261f, #193b2e);
	}

	.tile.terrain-field {
		background:
			repeating-linear-gradient(135deg, rgba(214, 191, 110, 0.08) 0 2px, transparent 2px 11px),
			linear-gradient(145deg, #292716, #35321e);
	}

	.tile.terrain-hill {
		background:
			radial-gradient(ellipse at 35% 100%, rgba(191, 139, 86, 0.28) 0 28%, transparent 30%),
			radial-gradient(ellipse at 82% 100%, rgba(191, 139, 86, 0.2) 0 22%, transparent 24%),
			linear-gradient(145deg, #2a2119, #3a2d21);
	}

	.tile.terrain-water {
		background:
			repeating-linear-gradient(170deg, rgba(105, 178, 225, 0.14) 0 2px, transparent 2px 10px),
			linear-gradient(145deg, #0e263a, #143c58);
	}

	.tile.owner-north {
		--owner: #75abff;
	}

	.tile.owner-south {
		--owner: #ff8392;
	}

	.tile.owner-east {
		--owner: #43d9ac;
	}

	.tile.owner-neutral {
		--owner: #7b8799;
		border-style: dashed;
	}

	.tile.legal {
		outline: 2px dashed #ffd166;
		outline-offset: -6px;
	}

	.tile.selected {
		outline: 2px solid #ffffff;
		outline-offset: 2px;
		border-color: #ffffff;
	}

	.tile.fog {
		display: grid;
		place-items: center;
		border: 1px dashed #323844;
		background:
			repeating-linear-gradient(45deg, rgba(255, 255, 255, 0.025) 0 5px, transparent 5px 10px),
			#12151a;
		color: #4c5667;
		font: 15px var(--mono);
		cursor: default;
	}

	.terrain-icon {
		position: absolute;
		left: 50%;
		top: 48%;
		display: grid;
		place-items: center;
		width: 34%;
		max-width: 36px;
		min-width: 18px;
		transform: translate(-50%, -50%);
		color: rgba(241, 244, 250, 0.58);
	}

	.terrain-icon svg {
		display: block;
		width: 100%;
		height: auto;
	}

	.coord {
		position: absolute;
		left: 6px;
		bottom: 4px;
		color: rgba(241, 244, 250, 0.72);
		font: 10px var(--mono);
		text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
	}

	.owner-tag {
		position: absolute;
		right: 4px;
		top: 4px;
		display: grid;
		place-items: center;
		width: 18px;
		height: 18px;
		border-radius: 4px;
		background: #101216;
		border: 1px solid var(--owner);
		color: var(--owner);
		font: 700 10px var(--mono);
	}

	.tile.owner-north .owner-tag {
		color: #a9ceff;
	}

	.tile.owner-south .owner-tag {
		color: #ffb2ba;
	}

	.tile.owner-east .owner-tag {
		color: #94f2da;
	}

	.legal-plus {
		position: absolute;
		left: 5px;
		top: 4px;
		display: grid;
		place-items: center;
		width: 18px;
		height: 18px;
		border-radius: 50%;
		background: #ffd166;
		color: #241b05;
		font: 700 13px/1 var(--mono);
	}

	.map-caption {
		margin: 10px 2px 0;
		color: var(--faint);
		font-size: 11px;
		line-height: 1.45;
	}

	.map-caption strong {
		color: var(--sub);
		font-weight: 600;
	}

	.rail {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.inspector-body {
		padding: 13px 14px 14px;
	}

	.tile-summary {
		display: flex;
		align-items: center;
		gap: 11px;
		margin-bottom: 12px;
	}

	.terrain-preview {
		position: relative;
		display: block;
		width: 46px;
		height: 46px;
		flex: 0 0 46px;
		overflow: hidden;
		border: 2px solid var(--owner);
		border-radius: 7px;
		background: #1b2430;
	}

	.terrain-preview .terrain-icon {
		width: 24px;
		height: 24px;
	}

	.terrain-preview.owner-north {
		--owner: #75abff;
	}

	.terrain-preview.owner-south {
		--owner: #ff8392;
	}

	.terrain-preview.owner-east {
		--owner: #43d9ac;
	}

	.terrain-preview.owner-neutral {
		--owner: #7b8799;
	}

	.tile-summary strong {
		display: block;
		font-size: 15px;
	}

	.tile-summary small {
		display: block;
		margin-top: 1px;
		color: var(--sub);
		font-size: 12px;
	}

	.facts {
		margin: 0 0 12px;
		border-top: 1px solid var(--line);
	}

	.facts div {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
		padding: 8px 0;
		border-bottom: 1px solid var(--line);
	}

	.facts dt {
		color: var(--sub);
		font-size: 12px;
	}

	.facts dd {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		margin: 0;
		font-size: 12px;
		font-weight: 600;
		text-align: right;
	}

	.inspector-hint {
		margin: 0 0 10px;
		color: var(--sub);
		font-size: 12px;
		line-height: 1.5;
	}

	.expand-btn {
		width: 100%;
		padding: 10px 12px;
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

	.rank-list {
		display: flex;
		flex-direction: column;
		gap: 3px;
		margin: 0;
		padding: 11px 14px 8px;
		list-style: none;
	}

	.rank-list li {
		display: grid;
		grid-template-columns: 18px minmax(0, 1fr) auto;
		align-items: center;
		gap: 4px 7px;
		padding: 6px 5px;
		border-radius: 5px;
	}

	.rank-list li.mine {
		background: var(--selection);
	}

	.rank-pos {
		color: var(--faint);
		font: 11px var(--mono);
	}

	.rank-name {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
		font-weight: 500;
	}

	.rank-name small {
		color: var(--blue);
		font-size: 10px;
		font-weight: 600;
	}

	.rank-tiles {
		font: 600 13px var(--mono);
	}

	.rank-bar {
		grid-column: 2 / -1;
		display: block;
		height: 4px;
		overflow: hidden;
		border-radius: 99px;
		background: var(--line);
	}

	.rank-bar i {
		display: block;
		height: 100%;
		border-radius: 99px;
		background: #778398;
	}

	.rank-bar i.north {
		background: #75abff;
	}

	.rank-bar i.south {
		background: #ff8392;
	}

	.rank-bar i.east {
		background: #43d9ac;
	}

	.rail-note {
		margin: 0;
		padding: 0 14px 13px;
		color: var(--faint);
		font-size: 11px;
		line-height: 1.45;
	}

	.rail-error {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin: 0;
		padding: 13px 14px;
		color: var(--warn);
		font-size: 12px;
	}

	@media (max-width: 940px) {
		.stage-grid {
			grid-template-columns: minmax(0, 1fr) 270px;
		}
	}

	@media (max-width: 800px) {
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

		.map-body {
			padding: 9px;
		}

		.tile {
			aspect-ratio: 1.05;
		}

		.terrain-icon {
			width: 32%;
			max-width: 28px;
		}

		.owner-tag {
			width: 15px;
			height: 15px;
			font-size: 9px;
			right: 3px;
			top: 3px;
		}

		.legal-plus {
			width: 15px;
			height: 15px;
			font-size: 11px;
			left: 3px;
			top: 3px;
		}

		.coord {
			font-size: 8px;
			left: 4px;
			bottom: 2px;
		}

		.terrain-preview svg {
			width: 100%;
			height: 100%;
		}
	}

	@media (max-width: 600px) {
		.command-bar {
			align-items: flex-start;
			padding: 8px 10px;
		}

		.control-group {
			width: 100%;
			justify-content: space-between;
		}

		.role-tabs button,
		.view-tabs button {
			padding: 5px 8px;
			font-size: 11px;
		}

		.rail {
			display: flex;
		}

		.map-legend {
			font-size: 9px;
			gap: 4px 9px;
		}

		.map-grid {
			gap: 3px;
		}

		.tile {
			border-width: 1.5px;
			border-radius: 4px;
			aspect-ratio: 0.95;
		}

		.tile.legal {
			outline-offset: -4px;
		}

		.terrain-icon {
			top: 44%;
			width: 30%;
			min-width: 12px;
		}

		.coord {
			display: none;
		}

		.owner-tag {
			width: 13px;
			height: 13px;
			font-size: 8px;
			right: 2px;
			top: 2px;
			border-radius: 3px;
		}

		.legal-plus {
			width: 13px;
			height: 13px;
			font-size: 10px;
			left: 2px;
			top: 2px;
		}

		.terrain-preview {
			width: 40px;
			height: 40px;
			flex-basis: 40px;
		}

		.sql-panel summary small {
			display: none;
		}
	}
</style>
