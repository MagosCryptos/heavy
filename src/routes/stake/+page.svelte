<script lang="ts">
	import { Screen } from '$lib/components/layout';
	import { AmountInput } from '$lib/components/forms';
	import { Amount, TokenAmount } from '$lib/components/display';
	import { Button, Tabs, TokenIcon } from '$lib/components/ui';
	import { VotingPanel, ClaimBribesPanel, VotingHistory } from '$lib/components/governance';
	import { wallet, governance } from '$lib/stores';
	import type { Address } from '$lib/types';
	import { onMount } from 'svelte';

	let activeTab = $state('stake');
	let stakeAmount = $state('');

	const tabs = [
		{ id: 'stake', label: 'Stake' },
		{ id: 'rewards', label: 'Rewards' },
		{ id: 'voting', label: 'Voting' }
	];

	// Get real data from governance store
	const stakedAmount = $derived(
		governance.userState ? Number(governance.userState.stakedLQTY) / 1e18 : 0
	);
	const votingPower = $derived(
		governance.userVotingPower > 0n ? Number(governance.userVotingPower) / 1e18 : 0
	);

	// Mock rewards for now (would come from stake store)
	const earnedBold = 125.5;
	const earnedEth = 0.05;

	// Load governance data when wallet connects
	$effect(() => {
		if (wallet.address && activeTab === 'voting') {
			governance.refresh(wallet.address as Address);
		}
	});

	onMount(() => {
		if (wallet.address) {
			governance.refresh(wallet.address as Address);
		}
	});
</script>

<Screen title="Stake LQTY" subtitle="Stake LQTY to earn protocol fees and vote on governance">
	<div class="stake-container">
		<div class="stake-stats">
			<div class="stat-card">
				<span class="stat-label">Your Stake</span>
				<TokenAmount value={stakedAmount} symbol="LQTY" size="lg" />
			</div>
			<div class="stat-card">
				<span class="stat-label">Voting Power</span>
				<span class="voting-power"><Amount value={votingPower} decimals={0} size="lg" /></span>
			</div>
			<div class="stat-card">
				<span class="stat-label">Earned BOLD</span>
				<TokenAmount value={earnedBold} symbol="BOLD" size="lg" />
			</div>
		</div>

		<div class="stake-actions">
			<Tabs {tabs} bind:active={activeTab} />

			{#if activeTab === 'stake'}
				<div class="action-panel">
					<AmountInput
						bind:value={stakeAmount}
						symbol="LQTY"
						label="Stake Amount"
						maxValue="50000"
					/>
					<div class="button-group">
						<Button variant="primary" size="lg">Stake LQTY</Button>
						<Button variant="secondary" size="lg">Unstake</Button>
					</div>
				</div>
			{:else if activeTab === 'rewards'}
				<div class="action-panel">
					<div class="rewards-list">
						<div class="reward-item">
							<span class="reward-label">BOLD Rewards</span>
							<TokenAmount value={earnedBold} symbol="BOLD" />
						</div>
						<div class="reward-item">
							<span class="reward-label">ETH Rewards</span>
							<TokenAmount value={earnedEth} symbol="ETH" />
						</div>
					</div>
					<Button variant="primary" size="lg">Claim All Rewards</Button>
				</div>
			{:else}
				<div class="voting-section">
					<VotingPanel />
					<div class="voting-sidebar">
						<ClaimBribesPanel />
						<VotingHistory />
					</div>
				</div>
			{/if}
		</div>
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
		grid-template-columns: repeat(3, 1fr);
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
		color: #745DDF;
	}

	.stake-actions {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
	}

	.action-panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
		padding: var(--space-24);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.button-group {
		display: flex;
		gap: var(--space-12);
	}

	.rewards-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
	}

	.reward-item {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: var(--space-16);
		background-color: var(--color-surface-secondary);
		border-radius: var(--radius-md);
	}

	.reward-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.voting-section {
		display: grid;
		grid-template-columns: 1fr 380px;
		gap: var(--space-24);
	}

	.voting-sidebar {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
	}

	@media (max-width: 1024px) {
		.voting-section {
			grid-template-columns: 1fr;
		}
	}
</style>
