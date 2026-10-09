<script lang="ts">
	import { Screen } from '#lib/components/layout/index.js';
	import { TxModal } from '#lib/components/transactions/index.js';
	import { StakeActionForm } from '#lib/components/stake/index.js';
</script>

<Screen title="Unstake LQTY" subtitle="Withdraw your staked LQTY tokens">
	<StakeActionForm mode="unstake" />
	<TxModal />
</Screen>
