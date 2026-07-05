<script lang="ts">
	import { Screen } from '$lib/components/layout';
	import { TxModal } from '$lib/components/transactions';
	import { StakeActionForm } from '$lib/components/stake';
</script>

<Screen title="Stake LQTY" subtitle="Stake LQTY tokens to earn protocol fees and gain voting power">
	<StakeActionForm mode="stake" />
	<TxModal />
</Screen>
