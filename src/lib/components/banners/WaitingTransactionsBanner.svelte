<script lang="ts">
	import { Icon, InfoBanner } from '#lib/components/ui/index.js';
	import { wallet, waitingTransactions } from '#lib/stores/index.js';

	// A block is 12 s
	const RECHECK_MS = 12_000;

	// Count the account's transactions waiting to be mined when a wallet
	// connects or switches
	$effect(() => {
		if (wallet.address) waitingTransactions.fetch(wallet.address);
	});

	// and again while some are, until they land
	$effect(() => {
		if (wallet.address && waitingTransactions.count > 0) {
			return waitingTransactions.watch(RECHECK_MS);
		}
	});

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
