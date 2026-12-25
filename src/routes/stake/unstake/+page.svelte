<script lang="ts">
	import { Screen } from '#lib/components/layout/index.js';
	import { StakeActionForm } from '#lib/components/stake/index.js';
</script>

<Screen theme="stake" width="form" title="Unstake LQTY" subtitle="Withdraw your staked LQTY tokens">
	<StakeActionForm mode="unstake" />
</Screen>
