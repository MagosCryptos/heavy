<script lang="ts">
	import { Screen } from '#lib/components/layout/index.js';
	import { TokenAmount } from '#lib/components/display/index.js';
	import { Button, Alert } from '#lib/components/ui/index.js';
	import { wallet } from '#lib/stores/index.js';
	import {
		txContext,
		describeFlowStartError,
		getClaimStakingRewardsFlowDefinition,
		type ClaimStakingRewardsRequest
	} from '#lib/transactions/index.js';
	import { readStakingRewards, type StakingRewards } from '#lib/governance/stakingRewards.js';

	let isSubmitting = $state(false);
	// startFlow rejects before the tx modal exists when step building fails, so
	// a preparation failure has nowhere else to be shown.
	let startError = $state<string | null>(null);
	let loading = $state(false);

	// Staking rewards accrue in the V1 LQTYStaking contract, held by the
	// user's governance proxy: LUSD from V1 borrowing fees, ETH from V1
	// redemption fees. Gains already moved into the proxy count too. null
	// until read, or when the read failed.
	let rewards = $state<StakingRewards | null>(null);
	let loadFailed = $state(false);

	async function loadRewards(isCancelled: () => boolean = () => false) {
		const account = wallet.address;
		if (!account) {
			if (!isCancelled()) rewards = null;
			return;
		}

		loading = true;
		loadFailed = false;
		try {
			const next = await readStakingRewards(account);
			if (isCancelled()) return;
			rewards = next;
		} catch (error) {
			if (isCancelled()) return;
			console.error('Failed to load staking rewards:', error);
			rewards = null;
			loadFailed = true;
		} finally {
			if (!isCancelled()) loading = false;
		}
	}

	// A cancellation token discards an in-flight load if the account switches
	// or disconnects before it resolves, so a stale response can't show
	// another wallet's rewards.
	$effect(() => {
		rewards = null;
		loadFailed = false;
		if (!(wallet.isConnected && wallet.address)) {
			loading = false;
			return;
		}
		let cancelled = false;
		loadRewards(() => cancelled);
		return () => {
			cancelled = true;
		};
	});

	const hasRewards = $derived(rewards !== null && (rewards.lusd > 0n || rewards.eth > 0n));

	async function handleClaim() {
		if (!wallet.address || !hasRewards) return;

		isSubmitting = true;
		startError = null;
		try {
			const request: ClaimStakingRewardsRequest = {
				flowId: 'claimStakingRewards',
				account: wallet.address
			};
			const flowDef = getClaimStakingRewardsFlowDefinition(request);
			await txContext.startFlow(request, flowDef, { onSuccess: loadRewards });
		} catch (error) {
			console.error('Failed to start claim flow:', error);
			startError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}
</script>

<Screen title="Claim Rewards" subtitle="Claim your earned staking rewards">
	<div class="claim-panel">
		{#if startError}
			<Alert variant="error" title="Transaction not started">{startError}</Alert>
		{/if}

		{#if loadFailed}
			<Alert variant="error" title="Couldn't load your rewards">
				<Button variant="secondary" size="sm" onclick={() => loadRewards()}>Retry</Button>
			</Alert>
		{/if}

		<h3>Your Rewards</h3>
		<div class="rewards-list">
			<div class="reward-item">
				<div class="reward-info">
					<span class="reward-label">LUSD Rewards</span>
					<span class="reward-description">From V1 borrowing fees</span>
				</div>
				{#if rewards}
					<TokenAmount
						value={Number(rewards.lusd) / 1e18}
						symbol="LUSD"
						size="lg"
						showIcon={false}
					/>
				{:else}
					<span class="reward-unknown">—</span>
				{/if}
			</div>
			<div class="reward-item">
				<div class="reward-info">
					<span class="reward-label">ETH Rewards</span>
					<span class="reward-description">From V1 redemption fees</span>
				</div>
				{#if rewards}
					<TokenAmount value={Number(rewards.eth) / 1e18} symbol="ETH" size="lg" showIcon={false} />
				{:else}
					<span class="reward-unknown">—</span>
				{/if}
			</div>
		</div>

		<div class="claim-actions">
			{#if !wallet.isConnected}
				<Button variant="primary" size="lg" onclick={() => wallet.connect()}>Connect Wallet</Button>
			{:else}
				<Button
					variant="primary"
					size="lg"
					onclick={handleClaim}
					disabled={!hasRewards || isSubmitting || loading}
				>
					{isSubmitting ? 'Processing...' : 'Claim All Rewards'}
				</Button>
			{/if}
			<p class="claim-note">Rewards will be sent to your connected wallet</p>
		</div>
	</div>
</Screen>

<style>
	.claim-panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
		max-width: 480px;
	}

	.claim-panel h3 {
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
		margin: 0;
	}

	.rewards-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
	}

	.reward-item {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: var(--space-16);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.reward-info {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.reward-label {
		font-weight: var(--weight-semibold);
	}

	.reward-description {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.reward-unknown {
		font-size: var(--text-xl);
		color: var(--color-content-alt);
	}

	.claim-actions {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
	}

	.claim-note {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
		text-align: center;
		margin: 0;
	}
</style>
