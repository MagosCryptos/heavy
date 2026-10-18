<script lang="ts">
	import { InfoBanner } from '#lib/components/ui/index.js';
	import { onSharedGatewayPath } from '#lib/utils/gatewayPath.js';

	// On a path gateway (gateway.example/ipfs/<cid>/) every site the gateway
	// serves shares one origin: one localStorage and one set of wallet
	// "connected site" grants. Another site there can read this app's
	// WalletConnect session keys, or ask an injected wallet for the accounts
	// already granted here. Subdomain gateways and DNSLink give each site its
	// own origin. The dismissal isn't stored, since storage on this origin is
	// exactly what other sites can write. For the same reason a custom RPC or
	// subgraph saved here isn't used (web3/dataSourceOverride.ts).
	const host = window.location.host;
	const onPathGateway = onSharedGatewayPath();
	let dismissed = $state(false);
</script>

<InfoBanner
	show={onPathGateway && !dismissed}
	variant="warning"
	linkLabel="Learn more"
	linkHref="https://docs.ipfs.tech/how-to/address-ipfs-on-web/#path-gateway"
	onDismiss={() => (dismissed = true)}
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
		This copy of MagosCryptos is served from a shared IPFS gateway path. Every other site on {host}
		shares its storage and wallet permissions, so one of them could reuse your wallet connection, with
		requests that look like they come from MagosCryptos. Open MagosCryptos from a subdomain gateway or
		its own domain before connecting a wallet.
	{/snippet}
</InfoBanner>
