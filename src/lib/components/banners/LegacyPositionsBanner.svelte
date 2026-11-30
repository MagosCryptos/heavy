<script lang="ts">
	import { resolve } from '$app/paths';
	import { Icon, InfoBanner } from '#lib/components/ui/index.js';
	import { wallet, legacy } from '#lib/stores/index.js';

	// The account's V2-Legacy positions are read as this shows them, when a
	// wallet connects or switches (upstream LegacyPositionsBanner)
</script>

<InfoBanner
	show={!!wallet.address && legacy.hasAny}
	variant="warning"
	linkLabel="Check legacy positions"
	linkLabelMobile="Your Liquity V2-Legacy positions"
	linkHref={resolve('legacy/')}
	linkExternal={false}
>
	{#snippet icon()}
		<Icon name="warning" />
	{/snippet}
	{#snippet message()}
		You still have open positions on Liquity V2-Legacy.
	{/snippet}
</InfoBanner>
