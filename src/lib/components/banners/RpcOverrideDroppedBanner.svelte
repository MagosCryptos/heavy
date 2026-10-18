<script lang="ts">
	import { InfoBanner } from '#lib/components/ui/index.js';
	import { dataSources } from '#lib/stores/index.js';

	// Shown on the load after the stored RPC failed its boot check
	// (dataSources.verifyStoredRpc) and was removed
	let dismissed = $state(false);
</script>

<InfoBanner
	show={dataSources.droppedRpcReason !== null && !dismissed}
	variant="warning"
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
		Your own RPC was removed: {dataSources.droppedRpcReason} The app's RPC is in use again. You can set
		another in Data Sources, from About.
	{/snippet}
</InfoBanner>
