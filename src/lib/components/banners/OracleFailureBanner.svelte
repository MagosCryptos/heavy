<script lang="ts">
	import { Icon, InfoBanner } from '#lib/components/ui/index.js';
	import { prices, shutdown } from '#lib/stores/index.js';
	import { BRANCHES } from '#lib/internals/protocol/deployment.js';

	// A detected oracle failure that hasn't shut the branch down yet (see
	// prices.oracleFailed). A branch already in shutdown is left to the
	// ShutdownModeBanner, which outranks this one.
	const symbols = $derived(
		prices.symbolsWithOracleFailure.filter((symbol) => {
			const branch = BRANCHES.find((b) => b.symbol === symbol);
			return !branch || !shutdown.isBranchShutdown(branch.id);
		})
	);
</script>

<InfoBanner
	show={symbols.length > 0}
	variant="error"
	linkLabel="Learn more"
	linkLabelMobile="Oracle failure"
	linkHref="https://docs.liquity.org/v2-faq/borrowing-and-liquidations#what-is-shutdown-mode"
>
	{#snippet icon()}
		<Icon name="warning" />
	{/snippet}
	{#snippet message()}
		An oracle failure was detected on the {symbols.join(', ')} branch{symbols.length > 1
			? 'es'
			: ''}. The price shown is the last good price, and borrowing on {symbols.length > 1
			? 'them'
			: 'it'} will fail until {symbols.length > 1 ? 'they are' : 'it is'} shut down.
	{/snippet}
</InfoBanner>
