<script lang="ts">
	import { Icon, InfoBanner } from '#lib/components/ui/index.js';
	import { readV1Stake } from '#lib/legacy/v1.js';
	import { walletValue } from '#lib/models/walletValue.svelte.js';
	import { formatAmount } from '#lib/utils/format.js';

	// LQTY still staked in Liquity V1 earns no voting power or bribes (upstream
	// V1StakingBanner); it is withdrawn from V1's own frontends
	const stake = walletValue('read V1 LQTY stake', readV1Stake);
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
		<Icon name="info" />
	{/snippet}
	{#snippet message()}
		You have {amount} LQTY staked in Liquity V1.
	{/snippet}
</InfoBanner>
