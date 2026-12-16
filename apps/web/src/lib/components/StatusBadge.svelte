<script lang="ts">
	import type { LiveStatus } from "../live.svelte.ts";

	let { status }: { status: LiveStatus } = $props();
</script>

<span class="status" class:live={status === "live"} class:reconnecting={status === "reconnecting"} role="status">
	<i aria-hidden="true"></i>
	{#if status === "live"}
		Ao vivo
	{:else if status === "connecting"}
		Conectando…
	{:else}
		Reconectando…
	{/if}
</span>
