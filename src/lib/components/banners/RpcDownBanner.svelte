<script lang="ts">
	import { Icon, InfoBanner } from '#lib/components/ui/index.js';
	import { dataSources, rpcHealth } from '#lib/stores/index.js';
</script>

<InfoBanner
	show={rpcHealth.isDown}
	variant="error"
	actionLabel="Change RPC"
	onAction={() => dataSources.openModal()}
>
	{#snippet icon()}
		<Icon name="warning" />
	{/snippet}
	{#snippet message()}
		RPC connection error: unable to fetch data.
	{/snippet}
</InfoBanner>
