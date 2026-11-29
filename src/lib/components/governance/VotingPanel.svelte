<script lang="ts">
	import type { Address } from '#lib/types/index.js';
	import { governance, wallet } from '#lib/stores/index.js';
	import { Button, Alert, LoadingSpinner } from '#lib/components/ui/index.js';
	import { ConnectWalletButton } from '#lib/components/layout/index.js';
	import { Amount } from '#lib/components/display/index.js';
	import {
		txContext,
		FlowAction,
		allocateVotingPowerFlow,
		type AllocateVotingPowerRequest
	} from '#lib/transactions/index.js';
	import { VotingForm, FULL_STAKE_BPS } from '#lib/models/governance/votingForm.svelte.js';
	import StakeStateError from '../stake/StakeStateError.svelte';
	import EpochTimer from './EpochTimer.svelte';
	import InitiativeRow from './InitiativeRow.svelte';

	const submit = new FlowAction();

	// Track the connected account, not just the mount. A user who connects (or
	// switches accounts) after this panel is already on screen would otherwise
	// be left with no userState — which reads as "no staked LQTY" and disables
	// voting entirely until a reload. Without a wallet the epoch and the
	// initiatives still load; the page waited on an address before, and showed
	// "Loading governance state..." for good.
	$effect(() => {
		governance.refresh(wallet.address as Address | undefined);
	});

	// The allocations being edited, and what follows from them. A submit that
	// failed belongs to the account it was made as, so it goes with the edits.
	const form = new VotingForm(() => submit.clear());

	async function handleSubmit() {
		const account = wallet.address;
		const userState = governance.userState;
		if (!account || !userState) return;

		await submit.run('vote', async () => {
			// Get current allocations to reset
			const initiativesToReset = userState.allocations.map((a) => a.initiative);

			// Calculate LQTY amounts from percentages, over the submittable
			// allocations only — inactive initiatives revert allocateLQTY
			const request: AllocateVotingPowerRequest = {
				flowId: 'allocateVotingPower',
				account,
				initiativesToReset,
				allocations: form.allocationsFor(userState.stakedLQTY)
			};

			await txContext.startFlow(request, allocateVotingPowerFlow, {
				// Re-seed the form from the new on-chain state, once the stake
				// data has been read again. On failure the user's edits stay,
				// so they can retry.
				onSuccess: async (refreshed) => {
					await refreshed;
					form.reseed();
				}
			});
		});
	}

	// The countdown crossed zero. The epoch's start is on the chain, so the
	// timer fires until a read answers with the new epoch; only that answer
	// refreshes the rest, which is the old epoch's too: initiative states,
	// vote totals, bribes and the account's allocations.
	async function refreshOnEpochRoll() {
		const epoch = governance.governanceState?.epoch;
		// A read that fails proves nothing: the timer asks again next block
		const state = await governance.freshState().catch(() => null);
		if (state && state.epoch !== epoch) {
			governance.refresh(wallet.address as Address | undefined);
		}
	}

	function retryInitiatives() {
		governance.refresh(wallet.address as Address | undefined);
	}
</script>

<div class="voting-panel">
	{#if submit.error}
		<Alert variant="error" title="Votes not submitted">{submit.error}</Alert>
	{/if}

	<h2 class="panel-title">Governance Voting</h2>

	{#if !governance.governanceState && governance.statesError}
		<Alert variant="error" title="Couldn't load the governance epoch">
			<Button variant="secondary" size="sm" onclick={() => governance.refreshState()}>Retry</Button>
		</Alert>
	{:else}
		<EpochTimer
			governanceState={governance.governanceState}
			period={governance.period}
			nowSec={governance.nowSec}
			onExpire={refreshOnEpochRoll}
		/>
	{/if}

	{#if form.isCutoff}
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
				<span class="stat-value" class:warning={form.totalBps > FULL_STAKE_BPS}>
					{(form.totalBps / 100).toFixed(1)}%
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
			{#each form.rows as row (row.initiative.address)}
				<InitiativeRow
					initiative={row.initiative}
					voteTotals={row.initiative.voteTotals}
					bribe={row.initiative.bribe}
					inactiveLabel={row.inactiveLabel}
					userVote={row.userVote}
					userAllocationPercent={row.userAllocationPercent}
					onVoteChange={(vote, percent) => form.change(row.initiative.address, vote, percent)}
					forDisabled={row.forDisabled}
					cutoffError={row.cutoffError}
				/>
			{/each}
		</div>
	{/if}

	<div class="actions">
		{#if !wallet.isConnected}
			<p class="connect-note">Connect a wallet to vote.</p>
			<ConnectWalletButton />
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
					onclick={() => form.reset()}
					disabled={form.isEmpty || submit.isSubmitting}
				>
					Reset Votes
				</Button>
				<Button
					variant="primary"
					onclick={handleSubmit}
					disabled={!form.canSubmit || submit.isSubmitting || form.hasCutoffError}
				>
					{#if submit.isSubmitting}
						Submitting...
					{:else if form.isResettingAll}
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
