<script lang="ts">
	import type { Address, InitiativeStatus, Vote, VoteAllocations } from '$lib/types';
	import { governance, wallet } from '$lib/stores';
	import { Button, Alert, LoadingSpinner } from '$lib/components/ui';
	import { Amount } from '$lib/components/display';
	import {
		txContext,
		getAllocateVotingPowerFlowDefinition,
		type AllocateVotingPowerRequest
	} from '$lib/transactions';
	import { isInitiativeStatusActive, filterVoteAllocationsForSubmission } from '$lib/governance';
	import EpochTimer from './EpochTimer.svelte';
	import InitiativeRow from './InitiativeRow.svelte';
	import { onMount } from 'svelte';

	// Local state for vote allocations
	let voteAllocations = $state<VoteAllocations>({});
	let isSubmitting = $state(false);

	// Once the user starts editing, stop re-seeding from userState so a
	// background governance.refresh() can't wipe in-progress allocations.
	// Cleared after a submit/reset so the next load reflects fresh on-chain state.
	let userEdited = $state(false);

	// Get initiatives with their data
	const initiativesWithData = $derived(governance.getInitiativesWithData());

	// On-chain statuses, keyed by initiative address
	const initiativeStatuses = $derived.by(() => {
		const statuses: Record<Address, InitiativeStatus> = {};
		for (const [address, state] of Object.entries(governance.initiativeStates)) {
			statuses[address as Address] = state.status;
		}
		return statuses;
	});

	// Rows: inactive initiatives are hidden unless the user has an allocation
	// on them (kept visible so the votes can be cleared). Before statuses
	// have loaded, all rows show with their inputs disabled per-row. Sorted
	// allocated-first, then active-first.
	const statusesLoaded = $derived(Object.keys(governance.initiativeStates).length > 0);
	const visibleRows = $derived.by(() => {
		const rows = initiativesWithData.filter((initiative) => {
			if (!statusesLoaded) return true;
			const status = initiative.state?.status ?? 'nonexistent';
			return isInitiativeStatusActive(status) || voteAllocations[initiative.address];
		});
		return rows.sort((a, b) => {
			const aAllocated = voteAllocations[a.address] ? 1 : 0;
			const bAllocated = voteAllocations[b.address] ? 1 : 0;
			if (aAllocated !== bAllocated) return bAllocated - aAllocated;
			const aActive = isInitiativeStatusActive(a.state?.status ?? 'nonexistent') ? 1 : 0;
			const bActive = isInitiativeStatusActive(b.state?.status ?? 'nonexistent') ? 1 : 0;
			return bActive - aActive;
		});
	});

	// Allocations that can actually be submitted: votes on inactive
	// initiatives revert on-chain and are dropped from the vote args (their
	// reset is handled by the flow's on-chain candidate recomputation)
	const submittableAllocations = $derived(
		filterVoteAllocationsForSubmission(voteAllocations, initiativeStatuses)
	);

	// Total percentage over the SUBMITTABLE set only. Inactive allocations are
	// cleared on-chain by the flow, so they must not count against the 100% cap
	// (otherwise "Cast Votes" is wrongly disabled) nor trigger the over-100 warning.
	const totalAllocationPercent = $derived(
		Object.values(submittableAllocations).reduce((sum, v) => sum + (v?.percentage ?? 0) * 100, 0)
	);

	// Check if we can submit
	const canSubmit = $derived(
		wallet.isConnected &&
		governance.userState &&
		governance.userState.stakedLQTY > 0n &&
		totalAllocationPercent <= 100 &&
		Object.keys(submittableAllocations).length > 0
	);

	// Load user's current allocations on mount
	onMount(() => {
		if (wallet.address) {
			governance.refresh(wallet.address as Address);
		}
	});

	// Initialize allocations from user's current state (until the user edits)
	$effect(() => {
		if (!userEdited && governance.userState?.allocations) {
			const newAllocations: VoteAllocations = {};
			// Guard against a 0 stake (BigInt division by zero throws and would
			// break the reactive graph) — e.g. an unstake that hasn't cleared
			// its allocations yet.
			const staked = governance.userState.stakedLQTY;

			for (const allocation of governance.userState.allocations) {
				if (allocation.voteLQTY > 0n) {
					newAllocations[allocation.initiative] = {
						vote: 'for',
						value: allocation.voteLQTY,
						percentage: staked > 0n ? Number(allocation.voteLQTY * 10000n / staked) / 10000 : 0
					};
				} else if (allocation.vetoLQTY > 0n) {
					newAllocations[allocation.initiative] = {
						vote: 'against',
						value: allocation.vetoLQTY,
						percentage: staked > 0n ? Number(allocation.vetoLQTY * 10000n / staked) / 10000 : 0
					};
				}
			}

			voteAllocations = newAllocations;
		}
	});

	function handleVoteChange(initiative: Address, vote: Vote | null, percent: number) {
		userEdited = true;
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

			// Calculate LQTY amounts from percentages, over the submittable
			// allocations only — inactive initiatives revert allocateLQTY
			const entries = Object.entries(submittableAllocations);

			for (let i = 0; i < entries.length; i++) {
				const [address, allocation] = entries[i]!;
				if (!allocation?.vote) continue;

				initiatives.push(address as Address);

				// Each initiative gets exactly its own chosen share of the stake.
				// Flooring keeps the summed allocation at or below the user's
				// stake (a few wei of dust may go unallocated, which is harmless).
				// Partial allocations (total < 100%) must NOT dump the unallocated
				// remainder onto the last initiative.
				const amount = (stakedLQTY * BigInt(Math.floor(allocation.percentage * 10000))) / 10000n;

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

			// Refresh user state after the flow
			await governance.fetchUserState(wallet.address as Address);

			// Only re-seed the form from on-chain state after a successful vote;
			// on failure keep the user's edits so they can retry.
			if (txContext.isComplete) {
				userEdited = false;
			}
		} catch (error) {
			console.error('Failed to submit votes:', error);
		} finally {
			isSubmitting = false;
		}
	}

	function handleResetVotes() {
		voteAllocations = {};
		userEdited = true; // stay cleared; don't let the seed effect repopulate
	}
</script>

<div class="voting-panel">
	<h2 class="panel-title">Governance Voting</h2>

	<EpochTimer
		governanceState={governance.governanceState}
		onExpire={() => governance.fetchGovernanceState()}
	/>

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
			{#each visibleRows as initiative (initiative.address)}
				{@const userAllocation = voteAllocations[initiative.address]}
				<InitiativeRow
					{initiative}
					voteTotals={initiative.voteTotals}
					bribe={initiative.bribe}
					status={initiative.state?.status}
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
