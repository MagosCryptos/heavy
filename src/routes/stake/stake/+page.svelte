<script lang="ts">
	import { Screen } from '#lib/components/layout/index.js';
	import { StakeActionForm } from '#lib/components/stake/index.js';
</script>

<Screen
	theme="stake"
	width="form"
	title="Stake LQTY"
	subtitle="Stake LQTY tokens to earn protocol fees and gain voting power"
>
	<StakeActionForm mode="stake" />
</Screen>
