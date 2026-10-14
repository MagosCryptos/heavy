<script lang="ts">
	import { Alert, Button, Input } from '#lib/components/ui/index.js';
	import { troves } from '#lib/stores/index.js';
	import type { TroveLookup } from '#lib/troves/lookup.js';
	import type { BranchId } from '#lib/types/index.js';

	// Shown while the account's loans come from the chain because the
	// subgraph failed (troves.source), and while the subgraph is behind the
	// chain: it answered without loans the account holds, which were read from
	// the chain (troves.unindexedCount). The chain can miss some; a loan's id
	// adds it.
	let { onadded }: { onadded?: (branchId: BranchId, troveId: string) => void } = $props();

	let idText = $state('');
	let error = $state('');
	let looking = $state(false);

	const LOOKUP_ERRORS: Record<Exclude<TroveLookup['kind'], 'found'>, string> = {
		invalid: 'Enter a loan ID: 0x and hex digits, or a whole number.',
		notFound: 'No loan has that ID.',
		closed: 'That loan is closed.',
		notYours: 'That loan belongs to another account.'
	};

	async function add(e: Event) {
		e.preventDefault();
		looking = true;
		error = '';
		try {
			const result = await troves.addTrove(idText);
			if (result.kind === 'found') {
				idText = '';
				onadded?.(result.branchId, `0x${result.troveId.toString(16)}`);
			} else {
				error = LOOKUP_ERRORS[result.kind];
			}
		} catch (err) {
			console.error('Failed to look up the loan:', err);
			error = "Couldn't look the loan up. Try again.";
		} finally {
			looking = false;
		}
	}
</script>

{#if troves.source === 'chain' || troves.unindexedCount > 0 || troves.unlistedCount > 0}
	<div class="chain-listed">
		{#if troves.source === 'chain'}
			<Alert variant="warning" title="Loans listed from the chain">
				The subgraph isn't answering, so your loans were looked up on the chain.
				{#if troves.unlistedCount > 0}
					{troves.unlistedCount === 1
						? "One of them couldn't be listed."
						: `${troves.unlistedCount} of them couldn't be listed.`} Enter a loan's ID to add it.
				{/if}
			</Alert>
		{:else}
			<Alert variant="info" title="The subgraph is behind the chain">
				{#if troves.unindexedCount > 0}
					{troves.unindexedCount === 1
						? 'One of your loans isn’t'
						: `${troves.unindexedCount} of your loans aren’t`} in it yet, so {troves.unindexedCount ===
					1
						? 'it was'
						: 'they were'} read from the chain.
				{/if}
				{#if troves.unlistedCount > 0}
					{troves.unlistedCount === 1 ? 'One more' : `${troves.unlistedCount} more`} couldn’t be listed.
					Enter a loan’s ID to add it.
				{/if}
			</Alert>
		{/if}
		{#if troves.unlistedCount > 0}
			<form class="add-loan" onsubmit={add}>
				<Input label="Loan ID" placeholder="0x…" bind:value={idText} {error} />
				<Button type="submit" variant="secondary" disabled={looking || !idText.trim()}>
					{looking ? 'Looking up…' : 'Add loan'}
				</Button>
			</form>
		{/if}
	</div>
{/if}

<style>
	.chain-listed {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
		width: 100%;
		max-width: 640px;
		text-align: left;
	}

	.add-loan {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-8);
		max-width: 560px;
	}
</style>
