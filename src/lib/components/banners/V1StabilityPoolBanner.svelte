<script lang="ts">
	import { Icon, InfoBanner } from '#lib/components/ui/index.js';
	import { readV1StabilityPoolLqtyGain, V1_SP_LQTY_GAIN_THRESHOLD } from '#lib/legacy/v1.js';
	import { walletValue } from '#lib/models/walletValue.svelte.js';
	import { formatAmount } from '#lib/utils/format.js';

	// LQTY a Liquity V1 Stability Pool deposit earned and hasn't claimed
	// (upstream V1StabilityPoolBanner); shown from 1,000 LQTY, as upstream
	const gain = walletValue('read V1 Stability Pool LQTY gain', readV1StabilityPoolLqtyGain);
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
		<Icon name="info" />
	{/snippet}
	{#snippet message()}
		You have {amount} unclaimed LQTY in the Liquity V1 Stability Pool.
	{/snippet}
</InfoBanner>
