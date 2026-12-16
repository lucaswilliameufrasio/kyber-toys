<script lang="ts">
	import "../app.css";
	import { page } from "$app/state";

	let { children } = $props();

	const toys = [
		{ href: "/radar", label: "Radar", ready: true },
		{ href: "/pregao", label: "Pregão", ready: true },
		{ href: "/api/fronteiras", label: "Fronteiras", ready: false },
		{ href: "/api/formigueiro", label: "Formigueiro", ready: false },
		{ href: "/api/sql-arcade", label: "SQL Arcade", ready: false }
	];
</script>

<header class="site-header">
	<a class="brand" href="/" aria-label="Kyber Toys · início">
		<svg width="24" height="24" viewBox="0 0 26 26" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true">
			<path d="M3 2v22M22 2 10 13l12 11M3 13h7" />
		</svg>
		<span>Kyber Toys</span>
	</a>
	<nav aria-label="Navegação principal">
		{#each toys as toy}
			{#if toy.ready}
				<a
					href={toy.href}
					class:active={page.url.pathname === toy.href}
					aria-current={page.url.pathname === toy.href ? "page" : undefined}>{toy.label}</a
				>
			{:else}
				<span class="soon" title={`API ao vivo disponível em ${toy.href}`}>
					{toy.label}<small>API</small>
				</span>
			{/if}
		{/each}
	</nav>
</header>

<main class="site-main">
	{@render children()}
</main>

<footer class="site-footer">
	Projeto educacional · Dados fictícios · Kyber + PostgreSQL 19
</footer>

<style>
	.site-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 10px 20px;
		padding: 12px max(3vw, 16px);
		background: var(--paper);
		border-bottom: 1px solid var(--line);
	}

	.brand {
		display: inline-flex;
		align-items: center;
		gap: 9px;
		font-size: 17px;
		font-weight: 700;
		letter-spacing: -0.5px;
		white-space: nowrap;
	}

	.brand svg {
		color: var(--blue);
	}

	nav {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 18px;
	}

	nav a,
	nav .soon {
		padding: 6px 2px;
		color: var(--sub);
		font-size: 13px;
		font-weight: 600;
		white-space: nowrap;
	}

	nav a:hover {
		color: var(--text);
	}

	nav a.active {
		color: var(--blue);
	}

	nav .soon {
		opacity: 0.6;
		cursor: default;
	}

	nav .soon small {
		margin-left: 4px;
		padding: 1px 4px;
		border: 1px solid var(--line-strong);
		border-radius: 4px;
		font: 9px var(--mono);
		letter-spacing: 0.04em;
	}

	.site-main {
		min-height: calc(100vh - 135px);
	}

	.site-footer {
		padding: 18px 16px 24px;
		color: var(--faint);
		font-size: 12px;
		text-align: center;
	}

	@media (max-width: 720px) {
		.site-header {
			justify-content: center;
			padding: 10px 4%;
		}

		nav {
			gap: 2px 13px;
			justify-content: center;
		}

		nav a,
		nav .soon {
			font-size: 12px;
		}
	}
</style>
