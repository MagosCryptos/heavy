<script lang="ts">
	import { Icon, InfoBanner } from '#lib/components/ui/index.js';
	import { pools } from '#lib/stores/index.js';

	// Display names per collateral symbol
	const DISPLAY_SYMBOLS: Record<string, string> = {
		ETH: 'ETH',
		WSTETH: 'wstETH',
		RETH: 'rETH'
	};

	const shielded = $derived(pools.shieldedBranches);

	// "A", or "A, B and C" (upstream joinSymbols)
	const symbolList = $derived.by(() => {
		const names = shielded.map((p) => DISPLAY_SYMBOLS[p.symbol] ?? p.symbol);
		if (names.length <= 1) return names.join('');
		return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
	});

	const compactFormat = new Intl.NumberFormat(undefined, {
		notation: 'compact',
		maximumFractionDigits: 2
	});

	// SP headroom over branch debt for the single-branch copy
	const headroom = $derived.by(() => {
		const pool = shielded.length === 1 ? shielded[0] : undefined;
		if (!pool) return '';
		return compactFormat.format(Number(pool.totalDeposits - pool.branchDebt) / 1e18);
	});
</script>

<InfoBanner
	show={shielded.length > 0}
	variant="success"
	linkLabel="Learn more"
	linkHref="https://docs.liquity.org/v2-faq/redemptions-and-delegation"
>
	{#snippet icon()}
		<Icon name="shield-check" />
	{/snippet}
	{#snippet message()}
		{symbolList} borrowers are temporarily shielded from redemptions.
		{#if shielded.length === 1}
			The Stability Pool exceeds total branch debt by ${headroom}, so you can currently borrow at
			the <strong>0.5% minimum rate</strong>.
		{:else}
			Their Stability Pools exceed their total branch debt, so you can currently borrow at the
			<strong>0.5% minimum rate</strong>.
		{/if}
	{/snippet}
</InfoBanner>
