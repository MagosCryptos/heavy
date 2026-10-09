<script lang="ts">
	import { Screen } from '#lib/components/layout/index.js';
	import { ClaimBribesPanel } from '#lib/components/governance/index.js';
	import { TxModal } from '#lib/components/transactions/index.js';
	import { wallet, governance } from '#lib/stores/index.js';
	import type { Address } from '#lib/types/index.js';

	// Keep governance state fresh so the panel can scan for claimable bribes.
	$effect(() => {
		if (wallet.address) {
			governance.refresh(wallet.address as Address);
		}
	});
</script>

<Screen
	title="Claim Bribes"
	subtitle="Claim bribe rewards earned by voting for incentivized initiatives"
>
	<div class="bribes-container">
		<ClaimBribesPanel />
	</div>

	<TxModal />
</Screen>

<style>
	.bribes-container {
		max-width: 640px;
	}
</style>
