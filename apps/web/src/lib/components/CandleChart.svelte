<script lang="ts">
	import { formatInteger, formatMinute, formatPrice } from "../format.ts";
	import type { MarketCandle } from "../types.ts";

	let { candles, timeframe = 1 }: { candles: MarketCandle[]; timeframe?: number } = $props();

	let containerWidth = $state(800);
	let hovered = $state<number | null>(null);

	const grouped = $derived.by(() => {
		const groups: MarketCandle[] = [];
		for (let index = 0; index < candles.length; index += timeframe) {
			const chunk = candles.slice(index, index + timeframe);
			if (chunk.length === 0) {
				continue;
			}
			groups.push({
				minute: chunk[chunk.length - 1].minute,
				open: chunk[0].open,
				high: Math.max(...chunk.map((bar) => bar.high)),
				low: Math.min(...chunk.map((bar) => bar.low)),
				close: chunk[chunk.length - 1].close,
				volume: chunk.reduce((total, bar) => total + bar.volume, 0)
			});
		}
		return groups;
	});

	const activeIndex = $derived(
		grouped.length === 0 ? -1 : Math.min(grouped.length - 1, Math.max(0, hovered ?? grouped.length - 1))
	);
	const active = $derived(activeIndex >= 0 ? grouped[activeIndex] : null);

	const chart = $derived.by(() => {
		const width = Math.max(280, Math.round(containerWidth));
		const height = width < 560 ? 270 : 355;
		const padLeft = 8;
		const padRight = 56;
		const padTop = 12;
		const padBottom = 22;
		const plotWidth = width - padLeft - padRight;
		const plotHeight = height - padTop - padBottom;
		const priceHeight = plotHeight * 0.72;
		const volumeTop = priceHeight + 12;
		const count = grouped.length;

		if (count === 0) {
			return {
				width,
				height,
				padLeft,
				padRight,
				dx: 0,
				plotWidth,
				items: [] as Array<{
					x: number;
					up: boolean;
					wickTop: number;
					wickBottom: number;
					bodyTop: number;
					bodyHeight: number;
					bodyWidth: number;
					volumeY: number;
					volumeHeight: number;
				}>,
				grid: [] as Array<{ y: number; price: number }>,
				labels: [] as Array<{ x: number; text: string }>
			};
		}

		const lowest = Math.min(...grouped.map((bar) => bar.low));
		const highest = Math.max(...grouped.map((bar) => bar.high));
		const rawSpan = Math.max(1, highest - lowest);
		const low = lowest - rawSpan * 0.08;
		const high = highest + rawSpan * 0.08;
		const yPrice = (price: number) => padTop + ((high - price) / (high - low)) * priceHeight;
		const dx = plotWidth / count;
		const bodyWidth = Math.max(2, Math.min(12, dx * 0.62));
		const maxVolume = Math.max(1, ...grouped.map((bar) => bar.volume));
		const volumeHeight = Math.max(12, plotHeight - priceHeight - 16);

		const grid = Array.from({ length: 5 }, (_, index) => {
			const price = low + ((high - low) * index) / 4;
			return { y: yPrice(price), price: Math.round(price) };
		});

		const items = grouped.map((bar, index) => {
			const x = padLeft + dx * (index + 0.5);
			const up = bar.close >= bar.open;
			const bodyTop = yPrice(Math.max(bar.open, bar.close));
			const bodyBottom = yPrice(Math.min(bar.open, bar.close));
			const barVolumeHeight = (bar.volume / maxVolume) * volumeHeight;
			return {
				x,
				up,
				wickTop: yPrice(bar.high),
				wickBottom: yPrice(bar.low),
				bodyTop,
				bodyHeight: Math.max(1.5, bodyBottom - bodyTop),
				bodyWidth,
				volumeY: height - padBottom - barVolumeHeight,
				volumeHeight: barVolumeHeight
			};
		});

		const stride = Math.max(1, Math.ceil(count / Math.max(2, Math.floor(plotWidth / 78))));
		const labels: Array<{ x: number; text: string }> = [];
		for (let index = 0; index < count; index += stride) {
			labels.push({ x: items[index].x, text: formatMinute(grouped[index].minute) });
		}
		if ((count - 1) % stride !== 0) {
			const last = count - 1;
			labels.push({ x: items[last].x, text: formatMinute(grouped[last].minute) });
		}

		return {
			width,
			height,
			padLeft,
			padRight,
			dx,
			plotWidth,
			items,
			grid,
			labels,
			volumeTop
		};
	});

	function inspect(event: PointerEvent) {
		if (chart.dx <= 0 || grouped.length === 0) {
			return;
		}
		const rect = (event.currentTarget as SVGSVGElement).getBoundingClientRect();
		if (rect.width <= 0) {
			return;
		}
		const x = ((event.clientX - rect.left) / rect.width) * chart.width;
		const index = Math.floor((x - chart.padLeft) / chart.dx);
		hovered = Math.max(0, Math.min(grouped.length - 1, index));
	}
</script>

<div class="candle-chart" bind:clientWidth={containerWidth}>
	<div class="readout" aria-live="off">
		{#if active}
			<span class="mono">{formatMinute(active.minute)}</span>
			<span>Abertura <b>{formatPrice(active.open)}</b></span>
			<span>Máx. <b>{formatPrice(active.high)}</b></span>
			<span>Mín. <b>{formatPrice(active.low)}</b></span>
			<span>Fech. <b>{formatPrice(active.close)}</b></span>
			<span>Vol. <b>{formatInteger(active.volume)}</b></span>
		{:else}
			<span class="sub">Sem barras de preço disponíveis.</span>
		{/if}
	</div>

	{#if chart.items.length > 0}
		<svg
			class="plot"
			width={chart.width}
			height={chart.height}
			viewBox={`0 0 ${chart.width} ${chart.height}`}
			role="img"
			aria-label={`Gráfico de candles com ${grouped.length} barras; último fechamento ${active ? formatPrice(active.close) : "indisponível"}.`}
			onpointermove={inspect}
			onpointerleave={() => (hovered = null)}
		>
			{#each chart.grid as line}
				<line
					class="grid-line"
					x1={chart.padLeft}
					x2={chart.width - chart.padRight}
					y1={line.y}
					y2={line.y}
				/>
				<text
					class="axis"
					x={chart.width - chart.padRight + 8}
					y={line.y + 4}>{formatPrice(line.price)}</text
				>
			{/each}

			<line
				class="volume-separator"
				x1={chart.padLeft}
				x2={chart.width - chart.padRight}
				y1={chart.height - 24}
				y2={chart.height - 24}
			/>

			{#if activeIndex >= 0 && chart.items[activeIndex]}
				<line
					class="crosshair"
					x1={chart.items[activeIndex].x}
					x2={chart.items[activeIndex].x}
					y1={12}
					y2={chart.height - 24}
				/>
			{/if}

			{#each chart.items as item, index (index)}
				<g class="candle" class:selected={index === activeIndex}>
					<line
						x1={item.x}
						x2={item.x}
						y1={item.wickTop}
						y2={item.wickBottom}
						stroke={item.up ? "var(--up)" : "var(--down)"}
						stroke-width="1.2"
					/>
					<rect
						x={item.x - item.bodyWidth / 2}
						y={item.bodyTop}
						width={item.bodyWidth}
						height={item.bodyHeight}
						fill={item.up ? "var(--up)" : "var(--down)"}
					/>
					<rect
						class="volume"
						x={item.x - item.bodyWidth / 2}
						y={item.volumeY}
						width={item.bodyWidth}
						height={item.volumeHeight}
						fill={item.up ? "var(--up)" : "var(--down)"}
						opacity={index === activeIndex ? 0.8 : 0.45}
					/>
				</g>
			{/each}

			{#each chart.labels as label}
				<text class="axis time" x={label.x} y={chart.height - 6} text-anchor="middle">{label.text}</text>
			{/each}
		</svg>
	{/if}
</div>

<style>
	.candle-chart {
		width: 100%;
		min-width: 0;
	}

	.readout {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 13px;
		padding: 8px 12px 6px;
		color: var(--sub);
		font-size: 11px;
		line-height: 1.4;
	}

	.readout b {
		color: var(--text);
		font-weight: 500;
	}

	.plot {
		display: block;
		width: 100%;
		height: auto;
		touch-action: pan-y;
	}

	.grid-line {
		stroke: var(--line);
		stroke-width: 1;
	}

	.volume-separator {
		stroke: var(--line);
		stroke-width: 1;
	}

	.crosshair {
		stroke: var(--line-strong);
		stroke-width: 1;
		stroke-dasharray: 3 4;
	}

	.axis {
		fill: var(--sub);
		font: 10px var(--mono);
	}

	.axis.time {
		fill: var(--faint);
	}

	.candle {
		pointer-events: none;
	}
</style>
