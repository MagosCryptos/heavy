<script lang="ts">
	import { Icon, InfoBanner } from '#lib/components/ui/index.js';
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
		<Icon name="warning" />
	{/snippet}
	{#snippet message()}
		Your own RPC was removed: {dataSources.droppedRpcReason} The app's RPC is in use again. You can set
		another in Data Sources, from About.
	{/snippet}
</InfoBanner>
