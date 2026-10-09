<script lang="ts">
	import type { Address } from '#lib/types/index.js';
	import { governance, wallet } from '#lib/stores/index.js';
	import { Button, Alert, LoadingSpinner } from '#lib/components/ui/index.js';
	import { Amount } from '#lib/components/display/index.js';
	import { createSequenceGuard } from '#lib/utils/sequenceGuard.js';

	interface AllocationRecord {
		epoch: number;
		initiative: Address;
		initiativeName: string;
		voteLQTY: bigint;
		vetoLQTY: bigint;
		voteOffset: bigint;
		vetoOffset: bigint;
	}

	interface EpochGroup {
		epoch: number;
		allocations: AllocationRecord[];
		totalVoteLQTY: bigint;
		totalVetoLQTY: bigint;
	}

	let allocationHistory = $state<AllocationRecord[]>([]);
	let isLoading = $state(false);
	let error = $state<string | null>(null);
	let showAllEpochs = $state(false);

	// Group allocations by epoch
	const epochGroups = $derived.by(() => {
		const groups: Map<number, EpochGroup> = new Map();

		for (const allocation of allocationHistory) {
			if (!groups.has(allocation.epoch)) {
				groups.set(allocation.epoch, {
					epoch: allocation.epoch,
					allocations: [],
					totalVoteLQTY: 0n,
					totalVetoLQTY: 0n
				});
			}

			const group = groups.get(allocation.epoch)!;
			group.allocations.push(allocation);
			group.totalVoteLQTY += allocation.voteLQTY;
			group.totalVetoLQTY += allocation.vetoLQTY;
		}

		// Sort by epoch descending (most recent first)
		return Array.from(groups.values()).sort((a, b) => b.epoch - a.epoch);
	});

	// Limit displayed epochs unless "show all" is clicked
	const displayedEpochs = $derived.by(() => {
		const groups = epochGroups;
		return showAllEpochs ? groups : groups.slice(0, 5);
	});

	const hasMoreEpochs = $derived(epochGroups.length > 5);

	// Current epoch for context
	const currentEpoch = $derived(governance.governanceState?.epoch ?? 0n);

	// Latest-wins guard: this runs from a $effect (refires on initiatives/wallet
	// change) and the Refresh button, so overlapping runs must not resolve out
	// of order and show stale history.
	const historyGuard = createSequenceGuard();

	async function fetchHistory() {
		if (!wallet.address) return;

		const token = historyGuard.next();
		isLoading = true;
		error = null;

		try {
			const history = await governance.fetchUserAllocationHistory(wallet.address as Address);
			if (!historyGuard.isCurrent(token)) return;

			// Map initiative addresses to names
			allocationHistory = history.map((h) => {
				const initiative = governance.initiatives.find(
					(i) => i.address.toLowerCase() === h.initiative.toLowerCase()
				);
				return {
					...h,
					initiativeName:
						initiative?.name ?? `${h.initiative.slice(0, 8)}...${h.initiative.slice(-6)}`
				};
			});
		} catch (err) {
			if (!historyGuard.isCurrent(token)) return;
			console.error('Failed to fetch voting history:', err);
			error = 'Failed to load voting history';
		} finally {
			if (historyGuard.isCurrent(token)) isLoading = false;
		}
	}

	function formatEpochLabel(epoch: number): string {
		const current = Number(currentEpoch);
		if (epoch === current) return `Epoch ${epoch} (Current)`;
		if (epoch === current - 1) return `Epoch ${epoch} (Previous)`;
		return `Epoch ${epoch}`;
	}

	function getVoteType(allocation: AllocationRecord): 'for' | 'against' | 'none' {
		if (allocation.voteLQTY > 0n) return 'for';
		if (allocation.vetoLQTY > 0n) return 'against';
		return 'none';
	}

	function getVoteAmount(allocation: AllocationRecord): bigint {
		if (allocation.voteLQTY > 0n) return allocation.voteLQTY;
		if (allocation.vetoLQTY > 0n) return allocation.vetoLQTY;
		return 0n;
	}

	// Fetch on mount and refetch when wallet or initiatives change. The effect
	// already covers the mount case, so no separate onMount is needed.
	$effect(() => {
		if (wallet.address && governance.initiatives.length > 0) {
			fetchHistory();
		}
	});
</script>

<div class="voting-history">
	<div class="header">
		<h3 class="title">Voting History</h3>
		<Button variant="tertiary" size="sm" onclick={fetchHistory} disabled={isLoading}>
			{isLoading ? 'Loading...' : 'Refresh'}
		</Button>
	</div>

	{#if isLoading && allocationHistory.length === 0}
		<div class="loading-state">
			<LoadingSpinner size="md" />
			<span>Loading voting history...</span>
		</div>
	{:else if error}
		<Alert variant="error" title="Error">
			{error}
		</Alert>
	{:else if !wallet.isConnected}
		<p class="empty-state">Connect wallet to view voting history</p>
	{:else if allocationHistory.length === 0}
		<p class="empty-state">No voting history found</p>
	{:else}
		<div class="epochs-list">
			{#each displayedEpochs as group (group.epoch)}
				<div class="epoch-group">
					<div class="epoch-header">
						<span class="epoch-label">{formatEpochLabel(group.epoch)}</span>
						<div class="epoch-totals">
							{#if group.totalVoteLQTY > 0n}
								<span class="total-for">
									<Amount value={Number(group.totalVoteLQTY) / 1e18} decimals={2} /> LQTY For
								</span>
							{/if}
							{#if group.totalVetoLQTY > 0n}
								<span class="total-against">
									<Amount value={Number(group.totalVetoLQTY) / 1e18} decimals={2} /> LQTY Against
								</span>
							{/if}
						</div>
					</div>

					<div class="allocations-list">
						{#each group.allocations as allocation (allocation.initiative)}
							{@const voteType = getVoteType(allocation)}
							{@const amount = getVoteAmount(allocation)}
							{#if voteType !== 'none'}
								<div class="allocation-item">
									<div class="allocation-info">
										<span class="initiative-name">{allocation.initiativeName}</span>
										<span class="vote-type {voteType}">
											{voteType === 'for' ? 'Voted For' : 'Voted Against'}
										</span>
									</div>
									<div class="allocation-amount">
										<Amount value={Number(amount) / 1e18} decimals={2} /> LQTY
									</div>
								</div>
							{/if}
						{/each}
					</div>
				</div>
			{/each}
		</div>

		{#if hasMoreEpochs && !showAllEpochs}
			<div class="show-more">
				<Button variant="tertiary" size="sm" onclick={() => (showAllEpochs = true)}>
					Show {epochGroups.length - 5} more epochs
				</Button>
			</div>
		{/if}

		{#if showAllEpochs && hasMoreEpochs}
			<div class="show-more">
				<Button variant="tertiary" size="sm" onclick={() => (showAllEpochs = false)}>
					Show less
				</Button>
			</div>
		{/if}
	{/if}
</div>

<style>
	.voting-history {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
		padding: var(--space-20);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.header {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}

	.title {
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
		margin: 0;
	}

	.loading-state {
		display: flex;
		align-items: center;
		gap: var(--space-12);
		padding: var(--space-16);
		color: var(--color-content-alt);
	}

	.empty-state {
		padding: var(--space-16);
		text-align: center;
		color: var(--color-content-alt);
		font-size: var(--text-sm);
	}

	.epochs-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
	}

	.epoch-group {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
	}

	.epoch-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: var(--space-8) var(--space-12);
		background-color: var(--color-surface-secondary);
		border-radius: var(--radius-md);
	}

	.epoch-label {
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
	}

	.epoch-totals {
		display: flex;
		gap: var(--space-16);
		font-size: var(--text-xs);
	}

	.total-for {
		color: var(--color-success);
	}

	.total-against {
		color: var(--color-error);
	}

	.allocations-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding-left: var(--space-12);
	}

	.allocation-item {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: var(--space-8) var(--space-12);
		border-left: 2px solid var(--color-border);
	}

	.allocation-info {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.initiative-name {
		font-size: var(--text-sm);
	}

	.vote-type {
		font-size: var(--text-xs);
		font-weight: var(--weight-medium);
	}

	.vote-type.for {
		color: var(--color-success);
	}

	.vote-type.against {
		color: var(--color-error);
	}

	.allocation-amount {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.show-more {
		display: flex;
		justify-content: center;
	}
</style>
