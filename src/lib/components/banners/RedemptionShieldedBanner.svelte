<script lang="ts">
	import { InfoBanner } from '#lib/components/ui/index.js';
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
		if (shielded.length !== 1) return '';
		const pool = shielded[0];
		if (pool.branchDebt === null) return '';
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
			<path
				d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"
			/>
			<path d="m9 12 2 2 4-4" />
		</svg>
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
