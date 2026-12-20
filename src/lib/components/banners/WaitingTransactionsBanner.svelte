<script lang="ts">
	import { Icon, InfoBanner } from '#lib/components/ui/index.js';
	import { wallet } from '#lib/state/index.js';
	import { waitingTransactions } from '#lib/web3state/index.js';

	// The count is read as this shows it, for the account connected, and
	// again once a block while some are waiting (the web3state layer). A held
	// flow shows the same one
	const count = $derived(waitingTransactions.count);
</script>

<InfoBanner show={!!wallet.address && count > 0} variant="warning">
	{#snippet icon()}
		<Icon name="warning" />
	{/snippet}
	{#snippet message()}
		{count === 1
			? 'A transaction from this account is still waiting to be mined. A new one would queue behind it; your wallet can speed it up or cancel it.'
			: `${count} transactions from this account are still waiting to be mined. A new one would queue behind them; your wallet can speed them up or cancel them.`}
	{/snippet}
</InfoBanner>
