<svelte:head>
	<title>Pregão · Kyber Toys</title>
</svelte:head>

<script lang="ts">
	import CandleChart from "../../lib/components/CandleChart.svelte";
	import StatusBadge from "../../lib/components/StatusBadge.svelte";
	import {
		formatBRL,
		formatInteger,
		formatPercent,
		formatPrice,
		traderLabel
	} from "../../lib/format.ts";
	import { LiveResource } from "../../lib/live.svelte.ts";
	import type {
		MarketAccount,
		MarketCandle,
		MarketState,
		MarketTrade,
		PlaceOrderResult,
		PregaoRow,
		Trader,
		TradeSide
	} from "../../lib/types.ts";

	const TRADERS: readonly Trader[] = ["ada", "lin", "grace"];
	const TIMEFRAMES = [1, 5, 15] as const;

	let refreshTimer: ReturnType<typeof setTimeout> | undefined;
	const stream = new LiveResource<PregaoRow>("pregao", () => scheduleRefresh());

	let market = $state<MarketState | null>(null);
	let marketError = $state<string | null>(null);
	let refreshing = $state(false);
	let lastMarketAt = $state<number | null>(null);
	let marketRequest = 0;

	$effect(() => {
		stream.connect();
		void loadMarket();
		return () => {
			stream.disconnect();
			if (refreshTimer !== undefined) {
				clearTimeout(refreshTimer);
				refreshTimer = undefined;
			}
		};
	});

	function scheduleRefresh(): void {
		if (refreshTimer !== undefined) {
			clearTimeout(refreshTimer);
		}
		refreshTimer = setTimeout(() => {
			refreshTimer = undefined;
			void loadMarket();
		}, 70);
	}

	function isMarketState(value: unknown): value is MarketState {
		if (typeof value !== "object" || value === null) {
			return false;
		}
		const record = value as Record<string, unknown>;
		return (
			Array.isArray(record.accounts) &&
			Array.isArray(record.orders) &&
			Array.isArray(record.trades) &&
			Array.isArray(record.candles)
		);
	}

	async function loadMarket(): Promise<void> {
		const requestId = ++marketRequest;
		refreshing = true;
		try {
			const response = await fetch("/api/pregao/orders", {
				headers: { accept: "application/json" }
			});
			const payload: unknown = await response.json().catch(() => null);
			if (!response.ok) {
				throw new Error("Market unavailable");
			}
			if (!isMarketState(payload)) {
				throw new Error("Unexpected market payload");
			}
			if (requestId !== marketRequest) {
				return;
			}
			market = payload;
			marketError = null;
			lastMarketAt = Date.now();
		} catch {
			if (requestId !== marketRequest) {
				return;
			}
			marketError = "Não foi possível atualizar a conta e os negócios.";
		} finally {
			if (requestId === marketRequest) {
				refreshing = false;
			}
		}
	}

	let selectedTrader = $state<Trader>("ada");
	let side = $state<TradeSide>("buy");
	let price = $state<number | undefined>(1.01);
	let quantity = $state<number | undefined>(10);
	let timeframe = $state<1 | 5 | 15>(1);
	let submitting = $state(false);
	let orderError = $state<string | null>(null);
	let orderSuccess = $state<string | null>(null);

	const levels = $derived(stream.rows);
	const bids = $derived(
		levels.filter((level) => level.side === "buy").sort((a, b) => b.price - a.price)
	);
	const asks = $derived(
		levels.filter((level) => level.side === "sell").sort((a, b) => a.price - b.price)
	);
	const asksDesc = $derived([...asks].reverse());
	const maxRemaining = $derived(Math.max(1, ...levels.map((level) => level.remaining)));
	const bestBid = $derived(bids[0]?.price ?? null);
	const bestAsk = $derived(asks[0]?.price ?? null);
	const spread = $derived(bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null);
	const bidTotal = $derived(bids.reduce((sum, level) => sum + level.remaining, 0));
	const askTotal = $derived(asks.reduce((sum, level) => sum + level.remaining, 0));

	const accounts = $derived(market?.accounts ?? []);
	const trades = $derived(market?.trades ?? []);
	const candles = $derived(market?.candles ?? []);
	const selectedAccount = $derived(accounts.find((account) => account.trader === selectedTrader) ?? null);
	const latestTrade = $derived(trades.length > 0 ? trades[trades.length - 1] : null);
	const previousTrade = $derived(trades.length > 1 ? trades[trades.length - 2] : null);
	const lastPrice = $derived(latestTrade?.price ?? bestBid ?? null);
	const changePercent = $derived(
		latestTrade && previousTrade && previousTrade.price > 0
			? ((latestTrade.price - previousTrade.price) / previousTrade.price) * 100
			: null
	);
	const changeClass = $derived(
		changePercent === null ? "" : changePercent > 0 ? "up" : changePercent < 0 ? "down" : ""
	);

	const tape = $derived.by(() =>
		trades
			.map((trade, index) => ({
				...trade,
				direction:
					index === 0 || trades[index - 1].price === trade.price
						? "flat"
						: trade.price > trades[index - 1].price
							? "up"
							: "down"
			}))
			.reverse()
	);
	const recentTrades = $derived(tape.slice(0, 20).reverse());
	const maxTradeQuantity = $derived(Math.max(1, ...recentTrades.map((trade) => trade.quantity)));

	const depth = $derived.by(() => {
		if (bids.length === 0 && asks.length === 0) {
			return null;
		}
		const prices = levels.map((level) => level.price);
		const min = Math.min(...prices) - 1;
		const max = Math.max(...prices) + 1;
		const range = Math.max(1, max - min);
		const maxCumulative = Math.max(1, bidTotal, askTotal);
		const x = (priceCents: number) => 6 + ((priceCents - min) / range) * 288;
		const y = (cumulative: number) => 93 - (cumulative / maxCumulative) * 79;

		function areaPath(sideLevels: PregaoRow[]): string {
			if (sideLevels.length === 0) {
				return "";
			}
			let cumulative = 0;
			const points = sideLevels.map((level) => {
				cumulative += level.remaining;
				return { x: x(level.price), y: y(cumulative) };
			});
			let path = `M ${points[0].x} 94 L ${points[0].x} ${points[0].y.toFixed(2)}`;
			for (let index = 1; index < points.length; index += 1) {
				path += ` L ${points[index].x.toFixed(2)} ${points[index - 1].y.toFixed(2)} L ${points[index].x.toFixed(2)} ${points[index].y.toFixed(2)}`;
			}
			path += ` L ${points[points.length - 1].x.toFixed(2)} 94 Z`;
			return path;
		}

		return { bidPath: areaPath(bids), askPath: areaPath(asks) };
	});

	const priceCents = $derived(
		typeof price === "number" && Number.isFinite(price) && price > 0 ? Math.round(price * 100) : null
	);
	const estimatedTotal = $derived(
		priceCents !== null &&
			typeof quantity === "number" &&
			Number.isFinite(quantity) &&
			quantity > 0
			? priceCents * quantity
			: null
	);
	const missingFixture = $derived(
		stream.updates > 0 &&
			levels.length === 0 &&
			market !== null &&
			market.accounts.length === 0
	);
	const updatedLabel = $derived(
		lastMarketAt === null
			? "Aguardando conta e negócios"
			: `Conta atualizada às ${new Date(lastMarketAt).toLocaleTimeString("pt-BR", {
					hour: "2-digit",
					minute: "2-digit",
					second: "2-digit"
				})}`
	);

	function depthStyle(level: PregaoRow): string {
		const percent = Math.max(5, Math.round((level.remaining / maxRemaining) * 100));
		return `--depth: ${percent}%`;
	}

	function usePrice(cents: number): void {
		price = cents / 100;
		orderError = null;
		orderSuccess = null;
	}

	function clearMessages(): void {
		orderError = null;
		orderSuccess = null;
	}

	function setSide(next: TradeSide): void {
		side = next;
		clearMessages();
	}

	function describeOrderError(message: string, status: number): string {
		if (/Insufficient available cash/i.test(message)) {
			return "Saldo disponível insuficiente para esta compra.";
		}
		if (/Insufficient available shares/i.test(message)) {
			return "Ações disponíveis insuficientes para esta venda.";
		}
		if (/price must be/i.test(message) || /price \* quantity/i.test(message)) {
			return "Preço inválido para esta ordem.";
		}
		if (/quantity must be/i.test(message)) {
			return "Quantidade inválida para esta ordem.";
		}
		if (/trader must be/i.test(message)) {
			return "Escolha uma das contas disponíveis.";
		}
		if (status === 503) {
			return "Mercado indisponível no momento. Tente novamente.";
		}
		return message || "Não foi possível enviar a ordem.";
	}

	async function submitOrder(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (submitting) {
			return;
		}
		orderError = null;
		orderSuccess = null;
		if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) {
			orderError = "Informe um preço positivo.";
			return;
		}
		if (Math.abs(price * 100 - Math.round(price * 100)) > 1e-6) {
			orderError = "Use no máximo duas casas decimais no preço.";
			return;
		}
		if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity <= 0) {
			orderError = "A quantidade deve ser um número inteiro positivo.";
			return;
		}
		const cents = Math.round(price * 100);
		if (!Number.isSafeInteger(cents * quantity)) {
			orderError = "Ordem grande demais.";
			return;
		}

		submitting = true;
		try {
			const response = await fetch("/api/pregao/orders", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ trader: selectedTrader, side, price: cents, quantity })
			});
			const payload: unknown = await response.json().catch(() => null);
			if (!response.ok) {
				const raw =
					typeof payload === "object" &&
					payload !== null &&
					typeof (payload as { error?: unknown }).error === "string"
						? (payload as { error: string }).error
						: "";
				throw new Error(describeOrderError(raw, response.status));
			}
			const result = payload as PlaceOrderResult;
			orderSuccess =
				result.filled > 0
					? `Ordem #${result.id} registrada · ${formatInteger(result.filled)} ${result.filled === 1 ? "ação executada" : "ações executadas"}`
					: `Ordem #${result.id} registrada no livro.`;
			await loadMarket();
		} catch (error) {
			orderError = error instanceof Error ? error.message : "Não foi possível enviar a ordem.";
		} finally {
			submitting = false;
		}
	}
</script>

<div class="page">
	<header class="terminal-head">
		<div class="title-block">
			<p class="eyebrow">Kyber Toys · Pregão</p>
			<div class="title-row">
				<h1>Pregão</h1>
				<span class="ticker">KYB3 · Mercado simulado</span>
			</div>
		</div>

		<div class="quote" aria-label="Resumo do mercado">
			<div>
				<small>{latestTrade ? "Último negócio" : "Melhor compra"}</small>
				<strong>{lastPrice !== null ? formatBRL(lastPrice) : "—"}</strong>
			</div>
			<div>
				<small>Variação</small>
				<strong class={changeClass}
					>{changePercent !== null ? formatPercent(changePercent) : "—"}</strong
				>
			</div>
			<div>
				<small>Spread</small>
				<strong>{spread !== null ? formatBRL(spread) : "—"}</strong>
			</div>
		</div>

		<div class="head-status">
			<StatusBadge status={stream.status} />
			<span class="updated">{refreshing ? "Atualizando…" : updatedLabel}</span>
		</div>
	</header>

	{#if stream.error}
		<div class="banner" role="alert">
			<span>{stream.error}</span>
			<button class="btn" onclick={() => stream.retryNow()}>Tentar agora</button>
		</div>
	{/if}
	{#if marketError}
		<div class="banner" role="alert">
			<span>{marketError}</span>
			<button class="btn" onclick={() => loadMarket()}>Recarregar</button>
		</div>
	{/if}
	{#if missingFixture}
		<div class="banner info" role="status">
			Os dados de exemplo do Pregão não estão carregados. Rode
			<code>docker compose exec web node src/cli.ts seed pregao</code>.
		</div>
	{/if}

	<div class="terminal-grid">
		<section class="chart-panel card" aria-labelledby="chart-title">
			<div class="panel-head">
				<div>
					<h2 id="chart-title">KYB3 · Preço e volume</h2>
					<p>Barras de 1 minuto; execuções atualizam a barra atual.</p>
				</div>
				<div class="segmented" role="group" aria-label="Período dos candles">
					{#each TIMEFRAMES as option}
						<button
							type="button"
							class:active={timeframe === option}
							aria-pressed={timeframe === option}
							onclick={() => (timeframe = option)}>{option} min</button
						>
					{/each}
				</div>
			</div>
			{#if candles.length > 0}
				<CandleChart candles={candles} timeframe={timeframe} />
			{:else}
				<div class="empty-state">
					{#if market === null && !marketError}
						Carregando série de preços…
					{:else}
						Sem barras de preço para exibir.
					{/if}
				</div>
			{/if}
		</section>

		<section class="book-panel card" aria-labelledby="book-title">
			<div class="panel-head">
				<h2 id="book-title">Livro de ofertas</h2>
				<span class="panel-note">Toque no preço para usar</span>
			</div>
			<div class="book-scroll">
				<table class="book-table">
					<caption class="sr-only">Ofertas de venda</caption>
					<thead>
						<tr>
							<th scope="col">Venda (R$)</th>
							<th scope="col">Qtd.</th>
							<th scope="col">Ordens</th>
						</tr>
					</thead>
					<tbody>
						{#each asksDesc as level (level.price)}
							<tr class="ask-row">
								<td>
									<button
										type="button"
										class="price-button down"
										style={depthStyle(level)}
										aria-label={`Usar preço de venda ${formatBRL(level.price)}`}
										onclick={() => usePrice(level.price)}>{formatPrice(level.price)}</button
									>
								</td>
								<td>{formatInteger(level.remaining)}</td>
								<td>{formatInteger(level.orders)}</td>
							</tr>
						{:else}
							<tr>
								<td class="cell-empty" colspan="3">Sem ofertas de venda</td>
							</tr>
						{/each}
					</tbody>
				</table>

				<div class="spread-row">
					<strong>{lastPrice !== null ? formatBRL(lastPrice) : "—"}</strong>
					<small>{spread !== null ? `Spread ${formatBRL(spread)}` : "Spread —"}</small>
				</div>

				<table class="book-table">
					<caption class="sr-only">Ofertas de compra</caption>
					<thead>
						<tr>
							<th scope="col">Compra (R$)</th>
							<th scope="col">Qtd.</th>
							<th scope="col">Ordens</th>
						</tr>
					</thead>
					<tbody>
						{#each bids as level (level.price)}
							<tr class="bid-row">
								<td>
									<button
										type="button"
										class="price-button up"
										style={depthStyle(level)}
										aria-label={`Usar preço de compra ${formatBRL(level.price)}`}
										onclick={() => usePrice(level.price)}>{formatPrice(level.price)}</button
									>
								</td>
								<td>{formatInteger(level.remaining)}</td>
								<td>{formatInteger(level.orders)}</td>
							</tr>
						{:else}
							<tr>
								<td class="cell-empty" colspan="3">Sem ofertas de compra</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>

		<section class="order-panel card" aria-labelledby="order-title">
			<div class="panel-head">
				<h2 id="order-title">Ordem limitada</h2>
				<label class="trader-select">
					<span>Conta</span>
					<select
						bind:value={selectedTrader}
						onchange={clearMessages}
						aria-label="Conta do investidor"
					>
						{#each TRADERS as trader}
							<option value={trader}>{traderLabel(trader)}</option>
						{/each}
					</select>
				</label>
			</div>
			<div class="order-body">
				<div class="side-tabs" role="group" aria-label="Lado da ordem">
					<button
						type="button"
						class:active={side === "buy"}
						aria-pressed={side === "buy"}
						onclick={() => setSide("buy")}>Comprar</button
					>
					<button
						type="button"
						class:active={side === "sell"}
						aria-pressed={side === "sell"}
						onclick={() => setSide("sell")}>Vender</button
					>
				</div>

				<form onsubmit={submitOrder} novalidate>
					<label class="field">
						<span>Preço (R$)</span>
						<input
							id="order-price"
							type="number"
							min="0.01"
							step="0.01"
							inputmode="decimal"
							required
							bind:value={price}
							oninput={clearMessages}
						/>
					</label>
					<label class="field">
						<span>Quantidade</span>
						<input
							id="order-quantity"
							type="number"
							min="1"
							step="1"
							inputmode="numeric"
							required
							bind:value={quantity}
							oninput={clearMessages}
						/>
					</label>

					<div class="summary-line">
						<small>Total estimado</small>
						<strong>{estimatedTotal !== null ? formatBRL(estimatedTotal) : "—"}</strong>
					</div>
					<div class="summary-line">
						<small>Saldo disponível</small>
						<span>{selectedAccount ? formatBRL(selectedAccount.available_cash) : "—"}</span>
					</div>
					<div class="summary-line">
						<small>Ações disponíveis</small>
						<span>{selectedAccount ? formatInteger(selectedAccount.available_shares) : "—"}</span>
					</div>

					<button
						class="btn btn-primary submit-order"
						type="submit"
						disabled={submitting || !selectedAccount}
					>
						{submitting ? "Enviando…" : side === "buy" ? "Enviar compra" : "Enviar venda"}
					</button>
					<p class="order-note">Ordem fictícia executada contra o livro simulado.</p>

					{#if orderError}
						<p class="order-message error" role="alert">{orderError}</p>
					{:else if orderSuccess}
						<p class="order-message success" role="status">{orderSuccess}</p>
					{/if}
				</form>
			</div>
		</section>
	</div>

	<div class="bottom-grid">
		<section class="tape-panel card" aria-labelledby="tape-title">
			<div class="panel-head">
				<h2 id="tape-title">Últimos negócios</h2>
				<span class="panel-note">Comprador / vendedor</span>
			</div>
			{#if tape.length > 0}
				<div class="tape-scroll">
					<table class="tape-table">
						<thead>
							<tr>
								<th scope="col">#</th>
								<th scope="col">Preço</th>
								<th scope="col">Qtd.</th>
								<th scope="col">Comprador</th>
								<th scope="col">Vendedor</th>
							</tr>
						</thead>
						<tbody>
							{#each tape as trade (trade.id)}
								<tr>
									<td class="sub">{trade.id}</td>
									<td class={trade.direction === "up" ? "up" : trade.direction === "down" ? "down" : ""}>
										{formatBRL(trade.price)}
									</td>
									<td>{formatInteger(trade.quantity)}</td>
									<td>{traderLabel(trade.buyer)}</td>
									<td>{traderLabel(trade.seller)}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{:else}
				<div class="empty-state">Nenhum negócio registrado ainda.</div>
			{/if}
		</section>

		<section class="mini-panel card" aria-labelledby="depth-title">
			<div class="panel-head">
				<h2 id="depth-title">Profundidade</h2>
				<span class="panel-note">Acumulada</span>
			</div>
			{#if depth}
				<div class="mini-body">
					<svg
						class="mini-chart"
						viewBox="0 0 300 100"
						preserveAspectRatio="none"
						role="img"
						aria-label={`Profundidade acumulada: ${formatInteger(bidTotal)} ações em compra e ${formatInteger(askTotal)} em venda.`}
					>
						{#if depth.bidPath}
							<path d={depth.bidPath} fill="rgba(67, 217, 172, 0.16)" stroke="var(--up)" stroke-width="1.5" />
						{/if}
						{#if depth.askPath}
							<path d={depth.askPath} fill="rgba(255, 131, 146, 0.14)" stroke="var(--down)" stroke-width="1.5" />
						{/if}
					</svg>
					<div class="mini-legend">
						<small class="up">Compra · {formatInteger(bidTotal)} ações</small>
						<small class="down">Venda · {formatInteger(askTotal)} ações</small>
					</div>
				</div>
			{:else}
				<div class="empty-state">Sem níveis no livro.</div>
			{/if}
		</section>

		<section class="mini-panel card" aria-labelledby="volume-title">
			<div class="panel-head">
				<h2 id="volume-title">Volume e direção</h2>
				<span class="panel-note">Últimos negócios</span>
			</div>
			{#if recentTrades.length > 0}
				<div class="mini-body">
					<svg
						class="mini-chart volume-chart"
						viewBox="0 0 200 92"
						preserveAspectRatio="none"
						role="img"
						aria-label={`Volume dos últimos ${recentTrades.length} negócios, colorido pela direção do preço.`}
					>
						<line x1="0" x2="200" y1="86" y2="86" stroke="var(--line-strong)" stroke-width="1" />
						{#each recentTrades as trade, index (trade.id)}
							{@const barHeight = Math.max(2, (trade.quantity / maxTradeQuantity) * 70)}
							<rect
								x={index * (200 / recentTrades.length) + 1}
								y={86 - barHeight}
								width={Math.max(2, 200 / recentTrades.length - 2)}
								height={barHeight}
								rx="1"
								fill={trade.direction === "up"
									? "var(--up)"
									: trade.direction === "down"
										? "var(--down)"
										: "var(--faint)"}
							>
								<title>#{trade.id} · {formatBRL(trade.price)} · {trade.quantity} ações</title>
							</rect>
						{/each}
					</svg>
					<div class="mini-legend">
						<small class="up">↑ Alta</small>
						<small class="down">↓ Baixa</small>
						<small class="sub">Estável</small>
					</div>
				</div>
			{:else}
				<div class="empty-state">Sem negócios para medir volume.</div>
			{/if}
		</section>
	</div>

	<details class="sql-panel">
		<summary>
			<span>Consulta SQL do livro</span>
			<small>{levels.length} níveis · PostgreSQL 19 · Kyber</small>
		</summary>
		<pre>SELECT side,
       price,
       coalesce(sum(quantity - filled), 0)::int AS remaining,
       count(*)::int AS orders
FROM toys_pregao.orders
WHERE status = 'open'
GROUP BY side, price
ORDER BY side, price DESC;</pre>
	</details>
</div>

<style>
	.page {
		width: min(1600px, 96%);
		margin: 0 auto;
		padding: 18px 0 8px;
	}

	.terminal-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 10px 24px;
		margin-bottom: 14px;
	}

	.title-block {
		min-width: 210px;
	}

	.eyebrow {
		margin-bottom: 4px;
		color: var(--blue);
		font: 11px var(--mono);
		letter-spacing: 0.05em;
		text-transform: uppercase;
	}

	.title-row {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 4px 12px;
	}

	h1 {
		margin: 0;
		font-size: clamp(25px, 2.7vw, 32px);
		line-height: 1.15;
		letter-spacing: -1px;
	}

	.ticker {
		color: var(--sub);
		font-size: 13px;
	}

	.quote {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px 28px;
	}

	.quote div {
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	.quote small {
		color: var(--sub);
		font-size: 11px;
	}

	.quote strong {
		font-size: 18px;
		font-weight: 600;
		letter-spacing: -0.3px;
		white-space: nowrap;
	}

	.head-status {
		display: flex;
		align-items: flex-end;
		flex-direction: column;
		gap: 2px;
	}

	.updated {
		color: var(--faint);
		font-size: 11px;
		white-space: nowrap;
	}

	.terminal-grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 268px 258px;
		gap: 8px;
		align-items: start;
	}

	.panel-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		min-height: 42px;
		padding: 9px 12px;
		border-bottom: 1px solid var(--line);
	}

	.panel-head h2 {
		margin: 0;
		font-size: 14px;
		letter-spacing: -0.2px;
	}

	.panel-head p {
		margin: 1px 0 0;
		color: var(--sub);
		font-size: 11px;
	}

	.panel-note {
		color: var(--sub);
		font-size: 11px;
		text-align: right;
		white-space: nowrap;
	}

	.chart-panel .panel-head,
	.book-panel .panel-head {
		min-height: 46px;
	}

	.segmented {
		display: inline-flex;
		gap: 2px;
		padding: 2px;
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--bg);
	}

	.segmented button {
		padding: 5px 9px;
		border: 0;
		border-radius: 4px;
		background: transparent;
		color: var(--sub);
		font-size: 12px;
		font-weight: 600;
	}

	.segmented button:hover {
		color: var(--text);
	}

	.segmented button.active {
		background: var(--selection);
		color: var(--blue);
	}

	.book-scroll {
		max-height: 470px;
		overflow-y: auto;
		scrollbar-color: var(--line-strong) transparent;
	}

	.book-table {
		width: 100%;
		border-collapse: collapse;
		font: 12px var(--mono);
	}

	.book-table th {
		height: 30px;
		padding: 0 10px;
		background: var(--soft);
		color: var(--sub);
		font: 11px var(--sans);
		font-weight: 500;
		text-align: right;
	}

	.book-table th:first-child,
	.book-table td:first-child {
		width: 44%;
		padding-left: 12px;
		text-align: left;
	}

	.book-table th:last-child,
	.book-table td:last-child {
		padding-right: 12px;
	}

	.book-table td {
		height: 30px;
		padding: 0 10px;
		border-top: 1px solid rgba(43, 48, 58, 0.55);
		text-align: right;
		white-space: nowrap;
	}

	.price-button {
		position: relative;
		isolation: isolate;
		display: block;
		width: 100%;
		height: 28px;
		padding: 0 6px;
		overflow: hidden;
		border: 0;
		border-radius: 3px;
		background: transparent;
		font: 600 12px var(--mono);
		text-align: left;
	}

	.price-button::before {
		content: "";
		position: absolute;
		inset: 2px auto 2px 0;
		z-index: -1;
		width: var(--depth, 10%);
		border-radius: 2px;
		background: currentColor;
		opacity: 0.14;
	}

	.price-button:hover {
		background: var(--selection);
	}

	.cell-empty {
		height: 34px;
		color: var(--faint);
		font: 12px var(--sans);
		text-align: center !important;
	}

	.spread-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 9px 12px;
		border-block: 1px solid var(--line);
		background: var(--soft);
	}

	.spread-row strong {
		font-size: 14px;
		font-weight: 600;
	}

	.spread-row small {
		color: var(--sub);
		font-size: 11px;
	}

	.trader-select {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--sub);
		font-size: 11px;
	}

	.trader-select select {
		height: 27px;
		padding: 0 5px;
		border: 1px solid var(--line-strong);
		border-radius: 5px;
		background: var(--bg);
		color: var(--text);
		font-size: 12px;
		font-weight: 600;
	}

	.order-body {
		padding: 12px;
	}

	.side-tabs {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 6px;
		margin-bottom: 12px;
	}

	.side-tabs button {
		padding: 8px 6px;
		border: 1px solid var(--line);
		border-radius: 5px;
		background: transparent;
		color: var(--sub);
		font-size: 13px;
		font-weight: 600;
	}

	.side-tabs button:hover {
		color: var(--text);
	}

	.side-tabs button.active {
		border-color: var(--blue);
		background: var(--selection);
		color: var(--blue);
	}

	.field {
		display: block;
		margin-bottom: 10px;
		color: var(--sub);
		font-size: 12px;
	}

	.field span {
		display: block;
		margin-bottom: 3px;
	}

	.field input {
		display: block;
		width: 100%;
		height: 37px;
		padding: 0 10px;
		border: 1px solid var(--line-strong);
		border-radius: 5px;
		background: var(--bg);
		color: var(--text);
		font: 600 15px var(--mono);
		text-align: right;
	}

	.field input:focus {
		border-color: var(--blue);
		outline: 2px solid var(--selection);
		outline-offset: 1px;
	}

	.summary-line {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 10px;
		padding: 7px 0;
		border-top: 1px solid var(--line);
		font-size: 12px;
	}

	.summary-line small {
		color: var(--sub);
		font-size: 12px;
	}

	.summary-line strong {
		font-size: 14px;
		font-weight: 600;
	}

	.submit-order {
		width: 100%;
		margin-top: 10px;
		padding: 10px 12px;
	}

	.order-note {
		margin: 8px 0 0;
		color: var(--faint);
		font-size: 11px;
		line-height: 1.4;
		text-align: center;
	}

	.order-message {
		margin: 10px 0 0;
		padding: 8px 10px;
		border: 1px solid var(--line);
		border-radius: 5px;
		font-size: 12px;
		line-height: 1.4;
	}

	.order-message.error {
		border-color: #7d3f4a;
		background: #2a171b;
		color: #ffb3bd;
	}

	.order-message.success {
		border-color: #256b58;
		background: #132a24;
		color: #a7efd7;
	}

	.bottom-grid {
		display: grid;
		grid-template-columns: minmax(0, 1.45fr) minmax(220px, 1fr) minmax(220px, 1fr);
		gap: 8px;
		margin-top: 8px;
		align-items: stretch;
	}

	.tape-scroll {
		max-height: 184px;
		overflow: auto;
		scrollbar-color: var(--line-strong) transparent;
	}

	.tape-table {
		width: 100%;
		border-collapse: collapse;
		font: 12px var(--mono);
	}

	.tape-table th {
		position: sticky;
		top: 0;
		z-index: 1;
		height: 29px;
		padding: 0 10px;
		background: var(--soft);
		color: var(--sub);
		font: 11px var(--sans);
		font-weight: 500;
		text-align: right;
	}

	.tape-table td {
		height: 29px;
		padding: 0 10px;
		border-top: 1px solid rgba(43, 48, 58, 0.55);
		text-align: right;
		white-space: nowrap;
	}

	.tape-table th:first-child,
	.tape-table td:first-child {
		padding-left: 14px;
		text-align: left;
	}

	.tape-table th:last-child,
	.tape-table td:last-child {
		padding-right: 14px;
	}

	.mini-body {
		padding: 10px 12px 9px;
	}

	.mini-chart {
		display: block;
		width: 100%;
		height: 82px;
	}

	.volume-chart {
		height: 82px;
	}

	.mini-legend {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 4px 10px;
		margin-top: 5px;
	}

	.mini-legend small {
		font-size: 11px;
	}

	.sql-panel {
		margin-top: 8px;
	}

	.sql-panel summary {
		padding: 11px 14px;
	}

	.sql-panel pre {
		padding: 14px;
		font-size: 12px;
	}

	.banner code {
		font: 12px var(--mono);
	}

	@media (max-width: 1180px) {
		.terminal-grid {
			grid-template-columns: minmax(0, 1fr) 270px;
		}

		.chart-panel {
			grid-column: 1;
		}

		.book-panel {
			grid-column: 2;
			grid-row: span 2;
		}

		.order-panel {
			grid-column: 1;
		}

		.bottom-grid {
			grid-template-columns: minmax(0, 1.3fr) minmax(210px, 1fr);
		}

		.tape-panel {
			grid-column: 1 / -1;
		}
	}

	@media (max-width: 820px) {
		.page {
			width: 94%;
			padding-top: 14px;
		}

		.terminal-head {
			margin-bottom: 11px;
		}

		.quote {
			order: 3;
			width: 100%;
			gap: 8px 24px;
		}

		.head-status {
			align-items: flex-end;
		}

		.terminal-grid {
			grid-template-columns: 1fr;
		}

		.chart-panel,
		.book-panel,
		.order-panel {
			grid-column: 1;
			grid-row: auto;
		}

		.book-scroll {
			max-height: 360px;
		}

		.bottom-grid {
			grid-template-columns: 1fr;
		}

		.tape-panel {
			grid-column: auto;
		}

		.updated {
			font-size: 10px;
		}
	}

	@media (max-width: 520px) {
		.terminal-head {
			gap: 8px 12px;
		}

		.quote {
			justify-content: space-between;
			gap: 8px;
		}

		.quote strong {
			font-size: 16px;
		}

		.head-status {
			flex-direction: row;
			align-items: center;
			gap: 10px;
			width: 100%;
		}

		.panel-head {
			padding: 8px 10px;
			flex-wrap: wrap;
			gap: 6px 10px;
		}

		.panel-head p {
			display: none;
		}

		.order-body {
			padding: 10px;
		}

		.sql-panel summary small {
			display: none;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.segmented button,
		.price-button,
		.side-tabs button {
			transition: none;
		}
	}
</style>
