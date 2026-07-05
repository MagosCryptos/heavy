<script lang="ts">
	import { Screen } from '$lib/components/layout';
	import { TxModal } from '$lib/components/transactions';
	import { VotingPanel } from '$lib/components/governance';
</script>

<Screen title="Allocate Votes" subtitle="Allocate your voting power to initiatives">
	<VotingPanel />
	<TxModal />
</Screen>
