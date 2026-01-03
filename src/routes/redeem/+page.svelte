<script lang="ts">
	import { Screen } from '$lib/components/layout';
	import { AmountInput } from '$lib/components/forms';
	import { Amount, TokenAmount } from '$lib/components/display';
	import { Button, TokenIcon, Alert, Slider } from '$lib/components/ui';
	import { TxModal } from '$lib/components/transactions';
	import { wallet, prices } from '$lib/stores';
	import {
		txContext,
		getRedeemBoldFlowDefinition,
		type RedeemBoldRequest
	} from '$lib/transactions';
	import { parseEther } from 'viem';

	let redeemAmount = $state('');
	let maxIterationsPerCollateral = $state(10);
	let isSubmitting = $state(false);
	let showAdvanced = $state(false);

	// Get prices from store
	const ethPrice = $derived(prices.getRawPrice('ETH') ?? 2450);
	const rethPrice = $derived(prices.getRawPrice('RETH') ?? 2600);
	const wstethPrice = $derived(prices.getRawPrice('WSTETH') ?? 2700);

	// Mock data - TODO: Get actual redemption routing from contract
	const redeemValue = $derived(parseFloat(redeemAmount) || 0);
	const fee = $derived(redeemValue * 0.005); // 0.5% fee
	const collateralReceived = $derived([
		{ symbol: 'ETH', amount: redeemValue * 0.5 / ethPrice, value: redeemValue * 0.5 },
		{ symbol: 'rETH', amount: redeemValue * 0.3 / rethPrice, value: redeemValue * 0.3 },
		{ symbol: 'wstETH', amount: redeemValue * 0.2 / wstethPrice, value: redeemValue * 0.2 }
	]);

	// Large redemption warning threshold (100,000 BOLD)
	const LARGE_REDEMPTION_THRESHOLD = 100000;
	const isLargeRedemption = $derived(redeemValue >= LARGE_REDEMPTION_THRESHOLD);

	// Validation
	const isValidRedeem = $derived(wallet.isConnected && redeemValue > 0);

	async function handleRedeem() {
		if (!wallet.address || !isValidRedeem) return;

		isSubmitting = true;
		try {
			const request: RedeemBoldRequest = {
				flowId: 'redeemBold',
				account: wallet.address,
				amount: parseEther(redeemAmount),
				maxIterationsPerCollateral
			};
			const flowDef = getRedeemBoldFlowDefinition(request);
			await txContext.startFlow(request, flowDef);
			redeemAmount = '';
		} catch (error) {
			console.error('Failed to start redeem flow:', error);
		} finally {
			isSubmitting = false;
		}
	}
</script>

<Screen title="Redeem BOLD" subtitle="Exchange BOLD for underlying collateral at $1 value">
	<div class="redeem-container">
		<AmountInput
			bind:value={redeemAmount}
			symbol="BOLD"
			label="Redeem Amount"
			maxValue="1000000"
		/>

		<!-- Large redemption warning -->
		{#if isLargeRedemption}
			<Alert variant="info" title="Large Redemption">
				For large redemptions, the amount may be capped at {maxIterationsPerCollateral} loans
				per collateral branch to limit gas costs. You can redeem the remainder in a follow-up transaction.
			</Alert>
		{/if}

		<!-- Advanced Settings -->
		<div class="advanced-section">
			<button class="advanced-toggle" onclick={() => (showAdvanced = !showAdvanced)}>
				<span>Advanced Settings</span>
				<span class="toggle-icon">{showAdvanced ? '▲' : '▼'}</span>
			</button>
			{#if showAdvanced}
				<div class="advanced-content">
					<div class="setting-row">
						<div class="setting-info">
							<span class="setting-label">Max Iterations Per Collateral</span>
							<span class="setting-hint">
								Higher values redeem from more loans but cost more gas
							</span>
						</div>
						<div class="setting-control">
							<Slider
								bind:value={maxIterationsPerCollateral}
								min={1}
								max={50}
								step={1}
							/>
							<span class="setting-value">{maxIterationsPerCollateral}</span>
						</div>
					</div>
				</div>
			{/if}
		</div>

		{#if redeemValue > 0}
			<div class="summary">
				<h3 class="summary-title">Redemption Summary</h3>

				<div class="collateral-breakdown">
					<span class="breakdown-label">You will receive:</span>
					{#each collateralReceived as coll}
						<div class="collateral-item">
							<div class="collateral-info">
								<TokenIcon symbol={coll.symbol} size="sm" />
								<span class="collateral-symbol">{coll.symbol}</span>
							</div>
							<div class="collateral-amounts">
								<span class="collateral-amount"><Amount value={coll.amount} decimals={6} /></span>
								<span class="collateral-value">${coll.value.toFixed(2)}</span>
							</div>
						</div>
					{/each}
				</div>

				<div class="summary-row">
					<span class="summary-label">Redemption Fee (0.5%)</span>
					<span class="summary-value">-<Amount value={fee} decimals={2} /> BOLD</span>
				</div>

				<div class="summary-row total">
					<span class="summary-label">Net Value</span>
					<span class="summary-value">$<Amount value={redeemValue - fee} decimals={2} /></span>
				</div>
			</div>
		{/if}

		{#if !wallet.isConnected}
			<Button variant="primary" size="lg" onclick={() => wallet.connect()}>
				Connect Wallet
			</Button>
		{:else}
			<Button
				variant="primary"
				size="lg"
				disabled={!isValidRedeem || isSubmitting}
				onclick={handleRedeem}
			>
				{isSubmitting ? 'Processing...' : 'Redeem BOLD'}
			</Button>
		{/if}
	</div>

	<!-- Transaction Modal -->
	<TxModal />
</Screen>

<style>
	.redeem-container {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
		max-width: 480px;
	}

	.summary {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
		padding: var(--space-24);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.summary-title {
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
		margin: 0;
	}

	.collateral-breakdown {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
	}

	.breakdown-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.collateral-item {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: var(--space-12);
		background-color: var(--color-surface-secondary);
		border-radius: var(--radius-md);
	}

	.collateral-info {
		display: flex;
		align-items: center;
		gap: var(--space-8);
	}

	.collateral-symbol {
		font-weight: var(--weight-medium);
	}

	.collateral-amounts {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
	}

	.collateral-amount {
		font-weight: var(--weight-medium);
	}

	.collateral-value {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.summary-row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding-top: var(--space-12);
		border-top: 1px solid var(--color-border);
	}

	.summary-row.total {
		font-weight: var(--weight-semibold);
	}

	.summary-label {
		color: var(--color-content-alt);
	}

	.summary-value {
		font-weight: var(--weight-medium);
	}

	.advanced-section {
		display: flex;
		flex-direction: column;
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		overflow: hidden;
	}

	.advanced-toggle {
		display: flex;
		justify-content: space-between;
		align-items: center;
		width: 100%;
		padding: var(--space-16);
		background: none;
		border: none;
		cursor: pointer;
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		color: var(--color-content);
	}

	.advanced-toggle:hover {
		background-color: var(--color-surface-secondary);
	}

	.toggle-icon {
		font-size: var(--text-xs);
		color: var(--color-content-alt);
	}

	.advanced-content {
		padding: var(--space-16);
		border-top: 1px solid var(--color-border);
	}

	.setting-row {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
	}

	.setting-info {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.setting-label {
		font-weight: var(--weight-medium);
	}

	.setting-hint {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.setting-control {
		display: flex;
		align-items: center;
		gap: var(--space-16);
	}

	.setting-control :global(.slider) {
		flex: 1;
	}

	.setting-value {
		min-width: 32px;
		text-align: right;
		font-weight: var(--weight-semibold);
		font-family: var(--font-mono);
	}
</style>
