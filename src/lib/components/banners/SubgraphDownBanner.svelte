<script lang="ts">
	import { Icon, InfoBanner } from '#lib/components/ui/index.js';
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
		<Icon name="info" />
	{/snippet}
	{#snippet message()}
		Some data is currently unavailable (The Graph), functionality might be limited.
	{/snippet}
</InfoBanner>
