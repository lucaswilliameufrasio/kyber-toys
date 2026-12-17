<svelte:head>
	<title>Kyber Toys · SQL ao vivo com Kyber e PostgreSQL 19</title>
</svelte:head>

<script lang="ts">
	const toys = [
		{
			href: "/radar",
			name: "Radar",
			tag: "Ao vivo",
			description: "Veja onde os agentes estão trabalhando e onde duas sessões disputam o mesmo arquivo.",
			fact: "Linhas de atividade por agente",
			ready: true
		},
		{
			href: "/pregao",
			name: "Pregão",
			tag: "Ao vivo",
			description: "Acompanhe um mercado fictício: livro de ofertas, candles, conta e negócios no mesmo terminal.",
			fact: "Terminal de negociação",
			ready: true
		},
		{
			href: "/fronteiras",
			name: "Fronteiras",
			tag: "Ao vivo",
			description: "Expanda território para tiles vizinhos, com classificação ao vivo e visão filtrada por RLS.",
			fact: "Mapa com visibilidade por papel",
			ready: true
		},
		{
			href: "/formigueiro",
			name: "Formigueiro",
			tag: "Ao vivo",
			description: "Avance ticks determinísticos, siga rotas de troca e compare o estado derivado com o replay do seed.",
			fact: "Palco e feed de eventos",
			ready: true
		},
		{
			href: "/sql-arcade",
			name: "SQL Arcade",
			tag: "Ao vivo",
			description: "Escreva SELECTs em um sandbox descartável e veja o resultado mudar ao vivo, com limites e recusas explicadas.",
			fact: "Editor e resultado ao vivo",
			ready: true
		}
	];
</script>

<div class="home">
	<section class="intro">
		<p class="eyebrow">Kyber + PostgreSQL 19</p>
		<h1>SQL ao vivo, um brinquedo de cada vez.</h1>
		<p class="sub">
			Cinco experimentos independentes para entender resultados que se atualizam sem pedir de novo.
			Todas as cinco telas estão prontas para explorar localmente.
		</p>
	</section>

	<div class="toy-grid">
		{#each toys as toy}
			{#if toy.ready && toy.href}
				<a class="toy card ready" href={toy.href}>
					<div class="toy-top">
						<h2>{toy.name}</h2>
						<span class="badge live">{toy.tag}</span>
					</div>
					<p>{toy.description}</p>
					<div class="toy-bottom">
						<small>{toy.fact}</small>
						<span class="arrow" aria-hidden="true">Abrir →</span>
					</div>
				</a>
			{:else}
				<article class="toy card">
					<div class="toy-top">
						<h2>{toy.name}</h2>
						<span class="badge">{toy.tag}</span>
					</div>
					<p>{toy.description}</p>
					<div class="toy-bottom">
						<small>{toy.fact} · tela na próxima etapa</small>
					</div>
				</article>
			{/if}
		{/each}
	</div>
</div>

<style>
	.home {
		width: min(1120px, 92%);
		margin: 0 auto;
		padding: 38px 0 10px;
	}

	.intro {
		max-width: 680px;
		margin-bottom: 28px;
	}

	.eyebrow {
		margin-bottom: 8px;
		color: var(--blue);
		font: 12px var(--mono);
		letter-spacing: 0.06em;
		text-transform: uppercase;
	}

	h1 {
		margin-bottom: 10px;
		font-size: clamp(28px, 4.2vw, 46px);
		line-height: 1.12;
		letter-spacing: -1.5px;
	}

	.intro .sub {
		margin-bottom: 0;
		font-size: 15px;
		max-width: 600px;
	}

	.toy-grid {
		display: grid;
		grid-template-columns: repeat(6, minmax(0, 1fr));
		gap: 14px;
	}

	.toy {
		display: flex;
		flex-direction: column;
		grid-column: span 2;
		padding: 18px;
		transition:
			border-color 0.15s ease,
			transform 0.15s ease;
	}

	.toy.ready {
		grid-column: span 3;
	}

	a.toy:hover {
		border-color: var(--blue);
		transform: translateY(-1px);
	}

	.toy-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		margin-bottom: 8px;
	}

	h2 {
		margin: 0;
		font-size: 18px;
		letter-spacing: -0.3px;
	}

	.badge {
		padding: 2px 7px;
		border: 1px solid var(--line-strong);
		border-radius: 999px;
		color: var(--sub);
		font-size: 11px;
		white-space: nowrap;
	}

	.badge.live {
		border-color: #256b58;
		background: #132a24;
		color: var(--up);
	}

	.toy p {
		margin-bottom: 18px;
		color: var(--sub);
		font-size: 13px;
		flex: 1;
	}

	.toy-bottom {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding-top: 12px;
		border-top: 1px solid var(--line);
	}

	.toy-bottom small {
		color: var(--faint);
		font-size: 12px;
	}

	.arrow {
		color: var(--blue);
		font-size: 13px;
		font-weight: 600;
		white-space: nowrap;
	}

	@media (max-width: 820px) {
		.home {
			padding-top: 24px;
		}

		.toy,
		.toy.ready {
			grid-column: span 3;
		}
	}

	@media (max-width: 560px) {
		.toy,
		.toy.ready {
			grid-column: span 6;
		}

		.toy p {
			margin-bottom: 14px;
		}
	}
</style>
