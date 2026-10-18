<script lang="ts">
	import { Icon, InfoBanner } from '#lib/components/ui/index.js';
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
		<Icon name="warning" />
	{/snippet}
	{#snippet message()}
		The {branchNames} branch{visibleBranches.length > 1 ? 'es are' : ' is'} in Safety Mode. Borrowing
		restrictions apply.
	{/snippet}
</InfoBanner>
