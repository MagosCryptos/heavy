<script lang="ts">
	import { Screen } from '#lib/components/layout/index.js';
	import { TxModal } from '#lib/components/transactions/index.js';
	import { VotingPanel } from '#lib/components/governance/index.js';
</script>

<Screen title="Allocate Votes" subtitle="Allocate your voting power to initiatives">
	<VotingPanel />
	<TxModal />
</Screen>
