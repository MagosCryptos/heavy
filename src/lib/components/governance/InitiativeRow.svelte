<script lang="ts">
	import type {
		Initiative,
		InitiativeVoteTotals,
		InitiativeBribe,
		Vote
	} from '#lib/types/index.js';
	import { AddressLink, Amount, TokenLabel } from '#lib/components/display/index.js';
	import { Button, Slider } from '#lib/components/ui/index.js';

	interface Props {
		initiative: Initiative;
		voteTotals?: InitiativeVoteTotals;
		bribe?: InitiativeBribe;
		userVote?: Vote | null;
		userAllocationPercent: number;
		onVoteChange: (vote: Vote | null, percent: number) => void;
		// During cutoff the "For" button is disabled unless the user already has a
		// "for" allocation here (they may still reduce it); Against and the slider
		// stay enabled so downvotes and reductions remain possible.
		forDisabled?: boolean;
		// Set when the current allocation is an illegal cutoff upvote (new/increased
		// "for"): render an inline note without clamping the slider.
		cutoffError?: boolean;
		// Why the initiative takes no new votes (its status, in words), or null
		// while it takes them. No default: a caller that forgets it would leave
		// an initiative open to votes that revert.
		inactiveLabel: string | null;
	}

	let {
		initiative,
		voteTotals,
		bribe,
		userVote = null,
		userAllocationPercent = 0,
		onVoteChange,
		forDisabled = false,
		cutoffError = false,
		inactiveLabel
	}: Props = $props();

	// Inactive initiatives cannot receive new votes
	const isActive = $derived(inactiveLabel === null);

	// Calculate vote totals as percentage
	const totalVoteLQTY = $derived(voteTotals?.voteLQTY ?? 0n);
	const totalVetoLQTY = $derived(voteTotals?.vetoLQTY ?? 0n);
	const totalLQTY = $derived(totalVoteLQTY + totalVetoLQTY);

	const votePercent = $derived(
		totalLQTY > 0n ? Number((totalVoteLQTY * 10000n) / totalLQTY) / 100 : 0
	);

	function handleVoteFor() {
		if (userVote === 'for') {
			onVoteChange(null, 0);
		} else {
			onVoteChange('for', userAllocationPercent || 10);
		}
	}

	function handleVoteAgainst() {
		if (userVote === 'against') {
			onVoteChange(null, 0);
		} else {
			onVoteChange('against', userAllocationPercent || 10);
		}
	}

	// Slider's onchange delivers the numeric value directly (not an Event)
	function handleAllocationChange(value: number) {
		onVoteChange(userVote, value);
	}
</script>

<div class={['initiative-row', { active: userVote !== null }]}>
	<div class="initiative-info">
		<div class="initiative-header">
			<span class="initiative-name">
				{#if initiative.url}
					<a href={initiative.url} target="_blank" rel="noopener noreferrer">{initiative.name}</a>
				{:else}
					{initiative.name}
				{/if}
			</span>
			<!-- The name is a file's word for it; two the file lacks read the same -->
			<AddressLink address={initiative.address} />
			{#if initiative.group}
				<span class="initiative-group">{initiative.group}</span>
			{/if}
			{#if !isActive}
				<span class="initiative-status">{inactiveLabel}</span>
			{/if}
		</div>
		{#if bribe && (bribe.boldAmount > 0n || bribe.tokenAmount > 0n)}
			<div class="bribe-info">
				<span class="bribe-label">Bribes:</span>
				{#if bribe.boldAmount > 0n}
					<span class="bribe-amount">
						<Amount value={bribe.boldAmount} decimals={2} suffix=" BOLD" />
					</span>
				{/if}
				{#if bribe.tokenAmount > 0n}
					<span class="bribe-amount">
						<Amount value={bribe.tokenAmount} units={bribe.tokenDecimals} decimals={2} />
						<TokenLabel symbol={bribe.tokenSymbol} address={bribe.tokenAddress} />
					</span>
				{/if}
			</div>
		{/if}
	</div>

	<div class="vote-stats">
		<!-- The totals below carry the same figures in text -->
		<div class="vote-bar" aria-hidden="true">
			<div class="vote-bar-fill for" style="width: {votePercent}%"></div>
			<!-- An initiative with no votes shows an empty bar, not a full red one -->
			<div
				class="vote-bar-fill against"
				style="width: {totalLQTY > 0n ? 100 - votePercent : 0}%"
			></div>
		</div>
		<div class="vote-totals">
			<span class="vote-for">
				<span class="vote-total-label">For</span>
				<Amount value={voteTotals?.voteLQTY} decimals={0} suffix=" LQTY" />
			</span>
			<span class="vote-against">
				<span class="vote-total-label">Against</span>
				<Amount value={voteTotals?.vetoLQTY} decimals={0} suffix=" LQTY" />
			</span>
		</div>
	</div>

	<div class="vote-controls">
		<div class="vote-buttons">
			<!-- On inactive initiatives, a press that CLEARS the current vote
			     stays enabled so users can remove votes from dead initiatives -->
			<Button
				variant={userVote === 'for' ? 'primary' : 'secondary'}
				pressed={userVote === 'for'}
				size="sm"
				onclick={handleVoteFor}
				disabled={forDisabled || (!isActive && userVote !== 'for')}
			>
				For
			</Button>
			<Button
				variant={userVote === 'against' ? 'primary' : 'secondary'}
				pressed={userVote === 'against'}
				size="sm"
				onclick={handleVoteAgainst}
				disabled={!isActive && userVote !== 'against'}
			>
				Against
			</Button>
		</div>
		{#if userVote !== null}
			<div class="allocation-slider">
				<Slider
					value={userAllocationPercent}
					ariaLabel="Share of your votes {userVote === 'for' ? 'for' : 'against'} {initiative.name}"
					valueText="{userAllocationPercent}%"
					min={0}
					max={100}
					step={1}
					onchange={handleAllocationChange}
					disabled={!isActive}
				/>
				<span class="allocation-value">{userAllocationPercent}%</span>
			</div>
		{/if}
		{#if cutoffError}
			<span class="cutoff-note">Upvotes can't be increased during cutoff</span>
		{/if}
	</div>
</div>

<style>
	.initiative-row {
		display: grid;
		grid-template-columns: 1fr 1fr auto;
		gap: var(--space-16);
		padding: var(--space-16);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		align-items: center;
	}

	.initiative-row.active {
		border-color: var(--color-accent-line);
		background-color: var(--color-surface-secondary);
	}

	.initiative-info {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.initiative-header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4) var(--space-8);
	}

	.initiative-name {
		font-weight: var(--weight-semibold);
		font-size: var(--text-base);
	}

	.initiative-group {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
		background-color: var(--color-surface-secondary);
		padding: var(--space-2) var(--space-8);
		border-radius: var(--radius-full);
	}

	.initiative-status {
		font-size: var(--text-sm);
		color: var(--color-warning-text);
		background-color: var(--color-warning-bg);
		padding: var(--space-2) var(--space-8);
		border-radius: var(--radius-full);
	}

	.bribe-info {
		display: flex;
		align-items: center;
		gap: var(--space-8);
		font-size: var(--text-sm);
	}

	.bribe-label {
		color: var(--color-content-alt);
	}

	.bribe-amount {
		color: var(--color-success-text);
		font-weight: var(--weight-medium);
	}

	.vote-stats {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
	}

	.vote-bar {
		display: flex;
		height: 8px;
		border-radius: var(--radius-full);
		overflow: hidden;
		background-color: var(--color-surface-secondary);
	}

	.vote-bar-fill.for {
		background-color: var(--color-success);
	}

	.vote-bar-fill.against {
		background-color: var(--color-error);
	}

	.vote-totals {
		display: flex;
		justify-content: space-between;
		font-size: var(--text-sm);
	}

	.vote-for {
		color: var(--color-success-text);
	}

	.vote-against {
		color: var(--color-error-text);
	}

	.vote-total-label {
		margin-right: var(--space-4);
		font-weight: var(--weight-medium);
	}

	.vote-controls {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
		min-width: 160px;
	}

	.vote-buttons {
		display: flex;
		gap: var(--space-8);
	}

	.allocation-slider {
		display: flex;
		align-items: center;
		gap: var(--space-8);
	}

	.allocation-value {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
		min-width: 40px;
		text-align: right;
	}

	.cutoff-note {
		font-size: var(--text-sm);
		color: var(--color-warning-text);
	}

	/* Three columns overflowed a phone screen by about 250px */
	@media (max-width: 640px) {
		.initiative-row {
			grid-template-columns: 1fr;
			align-items: stretch;
		}

		.vote-controls {
			min-width: 0;
		}
	}
</style>
