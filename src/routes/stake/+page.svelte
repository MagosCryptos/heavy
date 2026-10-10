<script lang="ts">
	import { resolve } from '$app/paths';
	import type { Path } from '$app/types';
	import { Screen } from '#lib/components/layout/index.js';
	import { Amount, TokenAmount } from '#lib/components/display/index.js';
	import { Alert } from '#lib/components/ui/index.js';
	import { wallet, governance } from '#lib/stores/index.js';
	import type { Address } from '#lib/types/index.js';

	// Real staking stats from the governance store
	const stakedAmount = $derived(
		governance.userState ? Number(governance.userState.stakedLQTY) / 1e18 : 0
	);

	// Keep governance state fresh for the stats and voting power
	$effect(() => {
		if (wallet.address) {
			governance.refresh(wallet.address as Address);
		}
	});

	// Each action is a real, wired sub-route — the hub links to them so they
	// are reachable from the primary nav (previously orphaned)
	const actions: { path: Path; title: string; description: string }[] = [
		{
			path: 'stake/stake/',
			title: 'Stake',
			description: 'Lock LQTY to earn protocol fees and accrue voting power.'
		},
		{
			path: 'stake/unstake/',
			title: 'Unstake',
			description: 'Withdraw staked LQTY back to your wallet.'
		},
		{
			path: 'stake/claim/',
			title: 'Claim Rewards',
			description: 'Collect accrued LUSD and ETH staking rewards.'
		},
		{
			path: 'stake/vote/',
			title: 'Vote',
			description: 'Allocate voting power across governance initiatives.'
		},
		{
			path: 'stake/bribes/',
			title: 'Claim Bribes',
			description: 'Claim bribe rewards from initiatives you voted for.'
		}
	];
</script>

<Screen title="Stake LQTY" subtitle="Stake LQTY to earn protocol fees and vote on governance">
	<div class="stake-container">
		{#if governance.userStateError}
			<!-- Without this the cards read as a stake of 0 -->
			<Alert variant="error" title="Stake unavailable">
				Couldn't load your staked LQTY. Refresh the page to try again.
			</Alert>
		{/if}
		<div class="stake-stats">
			<div class="stat-card">
				<span class="stat-label">Your Stake</span>
				<TokenAmount value={stakedAmount} symbol="LQTY" size="lg" />
			</div>
			<div class="stat-card">
				<!-- A share of all staked voting power, as upstream shows it; the raw
					 figure was LQTY·seconds, which means nothing to read -->
				<span class="stat-label">Voting Power</span>
				<span class="voting-power">
					{#if governance.userVotingPowerShare === null}
						—
					{:else}
						<Amount
							value={governance.userVotingPowerShare * 100}
							decimals={2}
							suffix="%"
							size="lg"
						/>
					{/if}
				</span>
			</div>
		</div>

		<div class="actions-grid">
			{#each actions as action (action.path)}
				<a class="action-card" href={resolve(action.path)}>
					<span class="action-title">{action.title}</span>
					<span class="action-description">{action.description}</span>
				</a>
			{/each}
		</div>

		{#if !wallet.isConnected}
			<p class="connect-note">Connect your wallet to stake, claim, and vote.</p>
		{/if}
	</div>
</Screen>

<style>
	.stake-container {
		display: flex;
		flex-direction: column;
		gap: var(--space-32);
		max-width: 800px;
	}

	.stake-stats {
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		gap: var(--space-16);
	}

	.stat-card {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
		padding: var(--space-16);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.stat-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.voting-power {
		font-size: var(--text-xl);
		font-weight: var(--weight-bold);
		color: #745ddf;
	}

	.actions-grid {
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		gap: var(--space-16);
	}

	.action-card {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
		padding: var(--space-24);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		text-decoration: none;
		color: inherit;
		transition: all var(--transition-fast);
	}

	.action-card:hover {
		border-color: var(--color-primary);
		background-color: var(--color-surface-secondary);
	}

	.action-title {
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
	}

	.action-description {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.connect-note {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
		margin: 0;
	}

	@media (max-width: 640px) {
		.actions-grid {
			grid-template-columns: 1fr;
		}
	}
</style>
