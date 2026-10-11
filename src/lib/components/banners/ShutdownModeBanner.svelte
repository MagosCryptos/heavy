<script lang="ts">
	import { InfoBanner } from '#lib/components/ui/index.js';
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
		The {shutdown.branchNamesInShutdown} branch{shutdown.branchesInShutdown.length > 1
			? 'es are'
			: ' is'} in Shutdown Mode. You can only close positions or redeem BOLD.
	{/snippet}
</InfoBanner>
