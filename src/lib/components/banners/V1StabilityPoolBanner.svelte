<script lang="ts">
	import { InfoBanner } from '#lib/components/ui/index.js';
	import { wallet } from '#lib/stores/index.js';
	import { readV1StabilityPoolLqtyGain, V1_SP_LQTY_GAIN_THRESHOLD } from '#lib/legacy/v1.js';
	import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
	import { formatAmount } from '#lib/utils/format.js';

	// LQTY a Liquity V1 Stability Pool deposit earned and hasn't claimed
	// (upstream V1StabilityPoolBanner); shown from 1,000 LQTY, as upstream
	const gain = new AsyncValue(
		() => {
			const account = wallet.address;
			return account ? () => readV1StabilityPoolLqtyGain(account) : null;
		},
		{ label: 'read V1 Stability Pool LQTY gain' }
	);
	const amount = $derived(formatAmount(gain.current, { decimals: 0 }));
</script>

<InfoBanner
	show={(gain.current ?? 0n) > V1_SP_LQTY_GAIN_THRESHOLD}
	variant="info"
	linkLabel="Claim and stake in V2"
	linkLabelMobile={`${amount} LQTY unclaimed in V1: claim and stake`}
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
		You have {amount} unclaimed LQTY in the Liquity V1 Stability Pool.
	{/snippet}
</InfoBanner>
