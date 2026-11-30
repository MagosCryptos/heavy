<script lang="ts">
	import { Screen } from '#lib/components/layout/index.js';
	import { ClaimBribesPanel } from '#lib/components/governance/index.js';
</script>

<Screen
	title="Claim Bribes"
	subtitle="Claim bribe rewards earned by voting for incentivized initiatives"
>
	<div class="bribes-container">
		<ClaimBribesPanel />
	</div>
</Screen>

<style>
	.bribes-container {
		max-width: 640px;
	}
</style>
