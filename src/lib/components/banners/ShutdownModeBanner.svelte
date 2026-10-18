<script lang="ts">
	import { Icon, InfoBanner } from '#lib/components/ui/index.js';
	import { shutdown } from '#lib/stores/index.js';
</script>

<InfoBanner
	show={shutdown.isAnyShutdown}
	variant="error"
	linkLabel="Learn more"
	linkLabelMobile="Shutdown Mode active"
	linkHref="https://docs.liquity.org/v2-faq/borrowing-and-liquidations#what-is-shutdown-mode"
>
	{#snippet icon()}
		<Icon name="warning" />
	{/snippet}
	{#snippet message()}
		The {shutdown.branchNamesInShutdown} branch{shutdown.branchesInShutdown.length > 1
			? 'es are'
			: ' is'} in Shutdown Mode. You can only close positions or redeem BOLD.
	{/snippet}
</InfoBanner>
