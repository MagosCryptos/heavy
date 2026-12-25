<script lang="ts">
	import { Screen, ConnectWalletButton } from '#lib/components/layout/index.js';
	import { TokenAmount } from '#lib/components/display/index.js';
	import { Button, Alert } from '#lib/components/ui/index.js';
	import { wallet } from '#lib/state/index.js';
	import {
		getFlowContext,
		type ClaimStakingRewardsRequest
	} from '#lib/state/transactions/index.js';
	import { Web3FlowSubmit } from '#lib/web3state/index.js';
	import { valueOfWalletStakingRewards } from '#lib/state/governance/walletStakingRewards.svelte.js';

	const flowContext = getFlowContext();

	const submit = new Web3FlowSubmit();
	const read = valueOfWalletStakingRewards();

	const hasRewards = $derived(
		read.current !== null && (read.current.lusd > 0n || read.current.eth > 0n)
	);
	const canClaim = $derived(hasRewards && read.current?.staked === true);

	async function handleClaim() {
		const account = wallet.address;
		if (!account || !canClaim) return;

		await submit.run('claim', async () => {
			const request: ClaimStakingRewardsRequest = {
				recipeId: 'claimStakingRewards',
				account
			};
			await flowContext.start(request);
		});
	}
</script>

<Screen
	theme="stake"
	width="form"
	title="Claim Rewards"
	subtitle="Claim your earned staking rewards"
>
	<div class="claim-panel">
		{#if submit.error}
			<Alert variant="error" title="Transaction not started">{submit.error}</Alert>
		{/if}

		{#if read.error}
			<Alert variant="error" title="Couldn't load your rewards">
				<Button variant="secondary" size="sm" onclick={() => read.refresh()}>Retry</Button>
			</Alert>
		{/if}

		<h3>Your Rewards</h3>
		<div class="rewards-list">
			<div class="reward-item">
				<div class="reward-info">
					<span class="reward-label">LUSD Rewards</span>
					<span class="reward-description">From V1 borrowing fees</span>
				</div>
				{#if read.current}
					<TokenAmount value={read.current.lusd} symbol="LUSD" size="lg" showIcon={false} />
				{:else}
					<span class="reward-unknown">—</span>
				{/if}
			</div>
			<div class="reward-item">
				<div class="reward-info">
					<span class="reward-label">ETH Rewards</span>
					<span class="reward-description">From V1 redemption fees</span>
				</div>
				{#if read.current}
					<TokenAmount value={read.current.eth} symbol="ETH" size="lg" showIcon={false} />
				{:else}
					<span class="reward-unknown">—</span>
				{/if}
			</div>
		</div>

		{#if hasRewards && !canClaim}
			<Alert variant="info" title="Stake LQTY to claim these">
				Your staking proxy holds them, and pays them out only while you have LQTY staked.
			</Alert>
		{/if}

		<div class="claim-actions">
			{#if !wallet.isConnected}
				<ConnectWalletButton />
			{:else}
				<Button
					variant="primary"
					size="lg"
					onclick={handleClaim}
					disabled={!canClaim || submit.isSubmitting}
				>
					{submit.isSubmitting ? 'Processing...' : 'Claim All Rewards'}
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
