<script lang="ts">
	import { InfoBanner } from '#lib/components/ui/index.js';
	import { wallet } from '#lib/stores/index.js';
	import { readV1Stake } from '#lib/legacy/v1.js';
	import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
	import { formatAmount } from '#lib/utils/format.js';

	// LQTY still staked in Liquity V1 earns no voting power or bribes (upstream
	// V1StakingBanner); it is withdrawn from V1's own frontends
	const stake = new AsyncValue(
		() => {
			const account = wallet.address;
			return account ? () => readV1Stake(account) : null;
		},
		{ label: 'read V1 LQTY stake' }
	);
	const amount = $derived(formatAmount(stake.current));
</script>

<InfoBanner
	show={(stake.current ?? 0n) > 0n}
	variant="info"
	linkLabel="Migrate to V2 to accrue voting power and earn bribes"
	linkLabelMobile={`${amount} LQTY in V1: migrate to V2`}
	linkHref="https://docs.liquity.org/v2-faq/lqty-staking"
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
		You have {amount} LQTY staked in Liquity V1.
	{/snippet}
</InfoBanner>
