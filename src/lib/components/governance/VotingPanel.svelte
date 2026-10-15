<script lang="ts">
	import { untrack } from 'svelte';
	import type { Address, InitiativeStatus, Vote, VoteAllocations } from '#lib/types/index.js';
	import { governance, wallet } from '#lib/stores/index.js';
	import { Button, Alert, LoadingSpinner } from '#lib/components/ui/index.js';
	import { Amount } from '#lib/components/display/index.js';
	import {
		txContext,
		describeFlowStartError,
		getAllocateVotingPowerFlowDefinition,
		type AllocateVotingPowerRequest
	} from '#lib/transactions/index.js';
	import {
		isInitiativeStatusActive,
		filterVoteAllocationsForSubmission,
		cutoffForButtonDisabled,
		isCutoffIllegalUpvote
	} from '#lib/governance/index.js';
	import StakeStateError from '../stake/StakeStateError.svelte';
	import EpochTimer from './EpochTimer.svelte';
	import InitiativeRow from './InitiativeRow.svelte';

	// Local state for vote allocations
	let voteAllocations = $state<VoteAllocations>({});
	let isSubmitting = $state(false);
	// startFlow rejects before the tx modal exists when step building fails, so
	// a preparation failure has nowhere else to be shown.
	let startError = $state<string | null>(null);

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

	// Total over the SUBMITTABLE set only, in basis points: integers add up
	// exactly, where percentages as floats made a 14/55/31 split come to
	// 100.00000000000001 and disabled the button. Inactive allocations are
	// cleared on-chain by the flow, so they must not count against the 100% cap
	// (otherwise "Cast Votes" is wrongly disabled) nor trigger the over-100 warning.
	const FULL_STAKE_BPS = 10_000;
	const totalAllocationBps = $derived(
		Object.values(submittableAllocations).reduce((sum, v) => sum + (v?.basisPoints ?? 0), 0)
	);

	// Cutoff period: the protocol only forbids new/increased upvotes; downvotes
	// and upvote reductions stay legal. Gate per-row against the user's current
	// on-chain allocation rather than blanket-disabling the whole panel.
	const isCutoff = $derived(governance.period === 'cutoff');

	// An amount of the stake in basis points, rounded down
	const toBps = (amount: bigint, staked: bigint) =>
		staked > 0n ? Number((amount * 10_000n) / staked) : 0;

	// Current on-chain allocations as { vote, share in basis points }, keyed by initiative.
	const currentOnchainAllocations = $derived.by(() => {
		const byInitiative: Record<Address, { vote: Vote; share: number }> = {};
		const staked = governance.userState?.stakedLQTY ?? 0n;
		if (staked === 0n) return byInitiative; // guard BigInt division by zero
		for (const a of governance.userState?.allocations ?? []) {
			if (a.voteLQTY > 0n) {
				byInitiative[a.initiative] = { vote: 'for', share: toBps(a.voteLQTY, staked) };
			} else if (a.vetoLQTY > 0n) {
				byInitiative[a.initiative] = { vote: 'against', share: toBps(a.vetoLQTY, staked) };
			}
		}
		return byInitiative;
	});

	// Any submittable allocation that is an illegal cutoff upvote blocks submit.
	const hasCutoffError = $derived.by(() => {
		if (!isCutoff) return false;
		for (const [address, allocation] of Object.entries(submittableAllocations)) {
			if (
				isCutoffIllegalUpvote(
					currentOnchainAllocations[address as Address],
					allocation?.vote ?? null,
					allocation?.basisPoints ?? 0
				)
			) {
				return true;
			}
		}
		return false;
	});

	// Clearing every allocation is itself a valid submission: allocateLQTY is
	// called with the on-chain initiatives to reset and no new votes, which
	// withdraws the user's voting power. Requiring a non-empty allocation set
	// made "Reset Votes" a dead end — it emptied the form and then disabled the
	// only button that could push that reset on-chain.
	const hasOnchainAllocations = $derived(
		(governance.userState?.allocations ?? []).some((a) => a.voteLQTY > 0n || a.vetoLQTY > 0n)
	);
	// Rows that allocate something. A row left at 0% is dropped from the vote
	// args, so it must not count as something to submit.
	const nonZeroAllocationCount = $derived(
		Object.values(submittableAllocations).filter((a) => a?.vote && a.basisPoints > 0).length
	);
	const isResettingAll = $derived(nonZeroAllocationCount === 0 && hasOnchainAllocations);

	// Check if we can submit
	const canSubmit = $derived(
		wallet.isConnected &&
			governance.userState &&
			governance.userState.stakedLQTY > 0n &&
			totalAllocationBps <= FULL_STAKE_BPS &&
			(nonZeroAllocationCount > 0 || isResettingAll)
	);

	// Track the connected account, not just the mount. A user who connects (or
	// switches accounts) after this panel is already on screen would otherwise
	// be left with no userState — which reads as "no staked LQTY" and disables
	// voting entirely until a reload. Without a wallet the epoch and the
	// initiatives still load; the page waited on an address before, and showed
	// "Loading governance state..." for good.
	$effect(() => {
		governance.refresh(wallet.address as Address | undefined);
	});

	// What was edited belongs to the account it was edited as. The next one's
	// own votes seed the form once they arrive (the store drops the previous
	// account's stake at once); an edit kept across the switch would be sized
	// from the new account's stake.
	let editedAs = wallet.address?.toLowerCase();
	$effect(() => {
		const account = wallet.address?.toLowerCase();
		untrack(() => {
			if (account === editedAs) return;
			editedAs = account;
			voteAllocations = {};
			userEdited = false;
			startError = null;
		});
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
						basisPoints: toBps(allocation.voteLQTY, staked)
					};
				} else if (allocation.vetoLQTY > 0n) {
					newAllocations[allocation.initiative] = {
						vote: 'against',
						value: allocation.vetoLQTY,
						basisPoints: toBps(allocation.vetoLQTY, staked)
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
					basisPoints: Math.round(percent * 100)
				}
			};
		}
	}

	async function handleSubmit() {
		if (!wallet.address || !governance.userState) return;

		isSubmitting = true;
		startError = null;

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
				const amount = (stakedLQTY * BigInt(allocation.basisPoints)) / 10_000n;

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
			const account = request.account;
			await txContext.startFlow(request, flowDef, {
				// Re-seed the form from the new on-chain state. On failure the
				// user's edits stay, so they can retry.
				onSuccess: async () => {
					await governance.fetchUserState(account);
					userEdited = false;
				}
			});
		} catch (error) {
			console.error('Failed to submit votes:', error);
			startError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}

	// The countdown crossed zero. The epoch's start is on the chain, so the
	// timer fires until a read answers with the new epoch; only that answer
	// refreshes the rest, which is the old epoch's too: initiative states,
	// vote totals, bribes and the account's allocations.
	async function refreshOnEpochRoll() {
		const epoch = governance.governanceState?.epoch;
		await governance.fetchGovernanceState();
		if (governance.governanceState?.epoch !== epoch) {
			await governance.refresh(wallet.address as Address | undefined);
		}
	}

	function retryInitiatives() {
		governance.refresh(wallet.address as Address | undefined);
	}

	function handleResetVotes() {
		voteAllocations = {};
		userEdited = true; // stay cleared; don't let the seed effect repopulate
	}
</script>

<div class="voting-panel">
	{#if startError}
		<Alert variant="error" title="Votes not submitted">{startError}</Alert>
	{/if}

	<h2 class="panel-title">Governance Voting</h2>

	{#if !governance.governanceState && governance.statesError}
		<Alert variant="error" title="Couldn't load the governance epoch">
			<Button variant="secondary" size="sm" onclick={() => governance.fetchGovernanceState()}
				>Retry</Button
			>
		</Alert>
	{:else}
		<EpochTimer governanceState={governance.governanceState} onExpire={refreshOnEpochRoll} />
	{/if}

	{#if isCutoff}
		<Alert variant="warning" title="Voting Cutoff">
			The voting cutoff period has begun. You can still downvote initiatives and reduce existing
			upvotes, but you can no longer add new upvotes or increase existing ones.
		</Alert>
	{/if}

	{#if governance.userState}
		<div class="user-stats">
			<div class="stat">
				<span class="stat-label">Staked LQTY</span>
				<span class="stat-value">
					<Amount value={governance.userState.stakedLQTY} decimals={2} />
				</span>
			</div>
			<div class="stat">
				<span class="stat-label">Voting Power Share</span>
				<span class="stat-value">
					{#if governance.userVotingPowerShare === null}
						—
					{:else}
						<Amount value={governance.userVotingPowerShare * 100} decimals={4} suffix="%" />
					{/if}
				</span>
			</div>
			<div class="stat">
				<span class="stat-label">Allocated</span>
				<span class="stat-value" class:warning={totalAllocationBps > FULL_STAKE_BPS}>
					{(totalAllocationBps / 100).toFixed(1)}%
				</span>
			</div>
		</div>
	{/if}

	{#if governance.initiativesLoading}
		<div class="loading-state">
			<LoadingSpinner size="lg" />
			<span>Loading initiatives...</span>
		</div>
	{:else if governance.initiativesError && governance.initiatives.length === 0}
		<Alert variant="error" title="Couldn’t load the initiatives">
			<p>Every source failed. Try again in a moment.</p>
			<Button variant="secondary" size="sm" onclick={retryInitiatives}>Retry</Button>
		</Alert>
	{:else}
		<!-- A failed refresh leaves the last list in place -->
		{#if governance.initiativesError}
			<div class="stale-alert">
				<Alert variant="warning" title="Couldn’t refresh the initiatives">
					<p>The list is from the last time it loaded and may be out of date.</p>
					<Button variant="secondary" size="sm" onclick={retryInitiatives}>Retry</Button>
				</Alert>
			</div>
		{/if}
		<div class="initiatives-list">
			{#each visibleRows as initiative (initiative.address)}
				{@const userAllocation = voteAllocations[initiative.address]}
				{@const currentAlloc = currentOnchainAllocations[initiative.address]}
				<InitiativeRow
					{initiative}
					voteTotals={initiative.voteTotals}
					bribe={initiative.bribe}
					status={initiative.state?.status}
					userVote={userAllocation?.vote ?? null}
					userAllocationPercent={Math.round((userAllocation?.basisPoints ?? 0) / 100)}
					onVoteChange={(vote, percent) => handleVoteChange(initiative.address, vote, percent)}
					forDisabled={cutoffForButtonDisabled(isCutoff, currentAlloc?.vote ?? null)}
					cutoffError={isCutoff &&
						isCutoffIllegalUpvote(
							currentAlloc,
							userAllocation?.vote ?? null,
							userAllocation?.basisPoints ?? 0
						)}
				/>
			{/each}
		</div>
	{/if}

	<div class="actions">
		{#if !wallet.isConnected}
			<p class="connect-note">Connect a wallet to vote.</p>
			<Button variant="primary" size="lg" onclick={() => wallet.connect()}>Connect Wallet</Button>
		{:else if governance.userStateError}
			<StakeStateError />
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
					disabled={!canSubmit || isSubmitting || hasCutoffError}
				>
					{#if isSubmitting}
						Submitting...
					{:else if isResettingAll}
						Withdraw All Votes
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
		color: var(--color-error-text);
	}

	.loading-state {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-16);
		padding: var(--space-32);
		color: var(--color-content-alt);
	}

	.stale-alert {
		margin-bottom: var(--space-12);
	}

	.initiatives-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
	}

	.actions {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-12);
	}

	.connect-note {
		margin: 0;
		color: var(--color-content-alt);
	}

	.action-buttons {
		display: flex;
		gap: var(--space-12);
	}
</style>
