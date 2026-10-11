<script lang="ts">
	import { InfoBanner } from '#lib/components/ui/index.js';
	import { safetyMode, shutdown } from '#lib/stores/index.js';

	// A shutdown branch outranks safety mode: suppress it here so only the
	// ShutdownModeBanner reports it (upstream priority rule)
	const visibleBranches = $derived(
		safetyMode.branchesInSafetyMode.filter((b) => !shutdown.isBranchShutdown(b.branchId))
	);
	const branchNames = $derived(visibleBranches.map((b) => b.symbol).join(', '));
</script>

<InfoBanner
	show={visibleBranches.length > 0}
	variant="error"
	linkLabel="Learn more"
	linkLabelMobile="Safety Mode active"
	linkHref="https://docs.liquity.org/v2-faq/borrowing-and-liquidations#what-is-safety-mode"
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
		The {branchNames} branch{visibleBranches.length > 1 ? 'es are' : ' is'} in Safety Mode. Borrowing
		restrictions apply.
	{/snippet}
</InfoBanner>
