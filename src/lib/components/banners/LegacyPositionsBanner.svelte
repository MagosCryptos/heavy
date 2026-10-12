<script lang="ts">
	import { resolve } from '$app/paths';
	import { InfoBanner } from '#lib/components/ui/index.js';
	import { wallet, legacy } from '#lib/stores/index.js';

	// Look for the account's V2-Legacy positions when a wallet connects or
	// switches (upstream LegacyPositionsBanner)
	$effect(() => {
		if (wallet.address) legacy.fetch(wallet.address);
	});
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
		You still have open positions on Liquity V2-Legacy.
	{/snippet}
</InfoBanner>
