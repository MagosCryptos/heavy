<script lang="ts">
	import { Screen } from '#lib/components/layout/index.js';
	import { ClaimBribesPanel } from '#lib/components/governance/index.js';
</script>

<Screen
	theme="stake"
	width="column"
	title="Claim Bribes"
	subtitle="Claim bribe rewards earned by voting for incentivized initiatives"
>
	<ClaimBribesPanel />
</Screen>
