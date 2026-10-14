<script lang="ts">
	import { InfoBanner } from '#lib/components/ui/index.js';
	import { prices, shutdown } from '#lib/stores/index.js';
	import { BRANCHES } from '#lib/web3/index.js';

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
			<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
			<path d="M12 9v4" />
			<path d="M12 17h.01" />
		</svg>
	{/snippet}
	{#snippet message()}
		An oracle failure was detected on the {symbols.join(', ')} branch{symbols.length > 1
			? 'es'
			: ''}. The price shown is the last good price, and borrowing on {symbols.length > 1
			? 'them'
			: 'it'} will fail until {symbols.length > 1 ? 'they are' : 'it is'} shut down.
	{/snippet}
</InfoBanner>
