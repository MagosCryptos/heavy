<script lang="ts">
	import type { Address, Vote, VoteAllocations } from '$lib/types';
	import { governance, wallet } from '$lib/stores';
	import { Button, Alert, LoadingSpinner } from '$lib/components/ui';
	import { Amount } from '$lib/components/display';
	import {
		txContext,
		getAllocateVotingPowerFlowDefinition,
		type AllocateVotingPowerRequest
	} from '$lib/transactions';
	import EpochTimer from './EpochTimer.svelte';
	import InitiativeRow from './InitiativeRow.svelte';
	import { onMount } from 'svelte';

	// Local state for vote allocations
	let voteAllocations = $state<VoteAllocations>({});
	let isSubmitting = $state(false);

	// Get initiatives with their data
	const initiativesWithData = $derived(governance.getInitiativesWithData());

	// Calculate total allocation percentage
	const totalAllocationPercent = $derived(
		Object.values(voteAllocations).reduce((sum, v) => sum + (v?.percentage ?? 0) * 100, 0)
	);

	// Check if we can submit
	const canSubmit = $derived(
		wallet.isConnected &&
		governance.userState &&
		governance.userState.stakedLQTY > 0n &&
		totalAllocationPercent <= 100 &&
		Object.keys(voteAllocations).length > 0
	);

	// Load user's current allocations on mount
	onMount(() => {
		if (wallet.address) {
			governance.refresh(wallet.address as Address);
		}
	});

	// Initialize allocations from user's current state
	$effect(() => {
		if (governance.userState?.allocations) {
			const newAllocations: VoteAllocations = {};

			for (const allocation of governance.userState.allocations) {
				if (allocation.voteLQTY > 0n) {
					newAllocations[allocation.initiative] = {
						vote: 'for',
						value: allocation.voteLQTY,
						percentage: Number(allocation.voteLQTY * 10000n / governance.userState.stakedLQTY) / 10000
					};
				} else if (allocation.vetoLQTY > 0n) {
					newAllocations[allocation.initiative] = {
						vote: 'against',
						value: allocation.vetoLQTY,
						percentage: Number(allocation.vetoLQTY * 10000n / governance.userState.stakedLQTY) / 10000
					};
				}
			}

			voteAllocations = newAllocations;
		}
	});

	function handleVoteChange(initiative: Address, vote: Vote | null, percent: number) {
		if (vote === null) {
			const { [initiative]: _, ...rest } = voteAllocations;
			voteAllocations = rest;
		} else {
			voteAllocations = {
				...voteAllocations,
				[initiative]: {
					vote,
					value: 0n, // Will be calculated on submit
					percentage: percent / 100
				}
			};
		}
	}

	async function handleSubmit() {
		if (!wallet.address || !governance.userState) return;

		isSubmitting = true;

		try {
			const stakedLQTY = governance.userState.stakedLQTY;

			// Build initiatives, votes, and vetoes arrays
			const initiatives: Address[] = [];
			const votes: bigint[] = [];
			const vetoes: bigint[] = [];

			// Get current allocations to reset
			const initiativesToReset = governance.userState.allocations.map((a) => a.initiative);

			// Calculate LQTY amounts from percentages
			let remainingLQTY = stakedLQTY;
			const entries = Object.entries(voteAllocations);

			for (let i = 0; i < entries.length; i++) {
				const [address, allocation] = entries[i]!;
				if (!allocation?.vote) continue;

				initiatives.push(address as Address);

				// Calculate LQTY amount for this allocation
				let amount: bigint;
				if (i === entries.length - 1) {
					// Last allocation gets remaining to avoid rounding issues
					amount = remainingLQTY;
				} else {
					amount = (stakedLQTY * BigInt(Math.floor(allocation.percentage * 10000))) / 10000n;
					remainingLQTY -= amount;
				}

				if (allocation.vote === 'for') {
					votes.push(amount);
					vetoes.push(0n);
				} else {
					votes.push(0n);
					vetoes.push(amount);
				}
			}

			const request: AllocateVotingPowerRequest = {
				flowId: 'allocateVotingPower',
				account: wallet.address as Address,
				initiativesToReset,
				initiatives,
				votes,
				vetoes
			};

			const flowDef = getAllocateVotingPowerFlowDefinition(request);
			await txContext.startFlow(request, flowDef);

			// Refresh user state after successful vote
			await governance.fetchUserState(wallet.address as Address);
		} catch (error) {
			console.error('Failed to submit votes:', error);
		} finally {
			isSubmitting = false;
		}
	}

	function handleResetVotes() {
		voteAllocations = {};
	}
</script>

<div class="voting-panel">
	<h2 class="panel-title">Governance Voting</h2>

	<EpochTimer governanceState={governance.governanceState} />

	{#if governance.governanceState?.period === 'cutoff'}
		<Alert variant="warning" title="Voting Cutoff">
			The voting cutoff period has begun. You can no longer change your votes for this epoch.
		</Alert>
	{/if}

	{#if governance.userState}
		<div class="user-stats">
			<div class="stat">
				<span class="stat-label">Staked LQTY</span>
				<span class="stat-value">
					<Amount value={Number(governance.userState.stakedLQTY) / 1e18} decimals={2} />
				</span>
			</div>
			<div class="stat">
				<span class="stat-label">Voting Power Share</span>
				<span class="stat-value">
					<Amount value={governance.userVotingPowerShare * 100} decimals={4} suffix="%" />
				</span>
			</div>
			<div class="stat">
				<span class="stat-label">Allocated</span>
				<span class="stat-value" class:warning={totalAllocationPercent > 100}>
					{totalAllocationPercent.toFixed(1)}%
				</span>
			</div>
		</div>
	{/if}

	{#if governance.initiativesLoading}
		<div class="loading-state">
			<LoadingSpinner size="lg" />
			<span>Loading initiatives...</span>
		</div>
	{:else if governance.initiativesError}
		<Alert variant="error" title="Error">
			Failed to load initiatives. Please try again.
		</Alert>
	{:else}
		<div class="initiatives-list">
			{#each initiativesWithData as initiative}
				{@const userAllocation = voteAllocations[initiative.address]}
				<InitiativeRow
					{initiative}
					voteTotals={initiative.voteTotals}
					bribe={initiative.bribe}
					userVote={userAllocation?.vote ?? null}
					userAllocationPercent={Math.round((userAllocation?.percentage ?? 0) * 100)}
					onVoteChange={(vote, percent) => handleVoteChange(initiative.address, vote, percent)}
					disabled={governance.governanceState?.period === 'cutoff'}
				/>
			{/each}
		</div>
	{/if}

	<div class="actions">
		{#if !wallet.isConnected}
			<Button variant="primary" size="lg" onclick={() => wallet.connect()}>
				Connect Wallet
			</Button>
		{:else if !governance.userState || governance.userState.stakedLQTY === 0n}
			<Alert variant="info" title="No Staked LQTY">
				You need to stake LQTY to participate in governance voting.
			</Alert>
		{:else}
			<div class="action-buttons">
				<Button
					variant="secondary"
					onclick={handleResetVotes}
					disabled={Object.keys(voteAllocations).length === 0 || isSubmitting}
				>
					Reset Votes
				</Button>
				<Button
					variant="primary"
					onclick={handleSubmit}
					disabled={!canSubmit || isSubmitting || governance.governanceState?.period === 'cutoff'}
				>
					{#if isSubmitting}
						Submitting...
					{:else}
						Cast Votes
					{/if}
				</Button>
			</div>
		{/if}
	</div>
</div>

<style>
	.voting-panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
	}

	.panel-title {
		font-size: var(--text-2xl);
		font-weight: var(--weight-bold);
		margin: 0;
	}

	.user-stats {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: var(--space-16);
	}

	.stat {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding: var(--space-12);
		background-color: var(--color-surface);
		border-radius: var(--radius-md);
	}

	.stat-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.stat-value {
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
	}

	.stat-value.warning {
		color: var(--color-error);
	}

	.loading-state {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-16);
		padding: var(--space-32);
		color: var(--color-content-alt);
	}

	.initiatives-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
	}

	.actions {
		display: flex;
		justify-content: center;
	}

	.action-buttons {
		display: flex;
		gap: var(--space-12);
	}
</style>
