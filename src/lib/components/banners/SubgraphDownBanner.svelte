<script lang="ts">
	import { InfoBanner } from '#lib/components/ui/index.js';
	import { subgraphHealth } from '#lib/stores/index.js';
</script>

<InfoBanner
	show={subgraphHealth.isDown}
	variant="info"
	linkLabel="Learn more"
	linkLabelMobile="Some data temporarily unavailable"
	linkHref="https://docs.liquity.org/v2-faq/borrowing-and-liquidations#what-happens-when-the-graph-is-down"
>
	{#snippet icon()}
		<svg
			xmlns="http://www.w3.org/2000/svg"
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
		>
			<circle cx="12" cy="12" r="10" />
			<path d="M12 16v-4" />
			<path d="M12 8h.01" />
		</svg>
	{/snippet}
	{#snippet message()}
		Some data is currently unavailable (The Graph), functionality might be limited.
	{/snippet}
</InfoBanner>
