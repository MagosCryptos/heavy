<script lang="ts">
	import { Screen } from '$lib/components/layout';
	import { TxModal } from '$lib/components/transactions';
	import { StakeActionForm } from '$lib/components/stake';
</script>

<Screen title="Unstake LQTY" subtitle="Withdraw your staked LQTY tokens">
	<StakeActionForm mode="unstake" />
	<TxModal />
</Screen>
