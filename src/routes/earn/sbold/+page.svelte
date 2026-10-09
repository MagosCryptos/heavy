<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Screen } from '#lib/components/layout/index.js';
	import { AmountInput } from '#lib/components/forms/index.js';
	import { Amount, TokenAmount } from '#lib/components/display/index.js';
	import { Button, Tabs, TokenIcon, Alert } from '#lib/components/ui/index.js';
	import { TxModal } from '#lib/components/transactions/index.js';
	import { wallet, sbold } from '#lib/stores/index.js';
	import { isSboldEnabled, previewSboldDeposit, previewSboldRedeem } from '#lib/sbold/index.js';
	import {
		txContext,
		describeFlowStartError,
		getSboldDepositFlowDefinition,
		getSboldRedeemFlowDefinition,
		type SboldDepositRequest,
		type SboldRedeemRequest
	} from '#lib/transactions/index.js';
	import { wagmiConfig, getProtocolContract } from '#lib/web3/index.js';
	import { readContract } from '@wagmi/core';
	import { parseEther, formatEther } from 'viem';

	// Redirect if SBOLD is not enabled
	onMount(() => {
		if (!isSboldEnabled()) {
			goto(resolve('earn'));
		}
	});

	// Vault stats are account-independent; the position is not. Tracking
	// wallet.address (rather than fetching once on mount) is what makes a
	// connect-after-load, or an account switch, show the right position instead
	// of an empty one or the previous account's.
	$effect(() => {
		if (!isSboldEnabled()) return;
		void wallet.address;
		sbold.fetchAll();
	});

	let activeTab = $state('deposit');
	let depositAmount = $state('');
	let redeemAmount = $state('');
	let isSubmitting = $state(false);
	// startFlow rejects before the tx modal exists when step building fails, so
	// a preparation failure has nowhere else to be shown.
	let startError = $state<string | null>(null);

	// User's BOLD balance feeds the deposit Max button; bumped after
	// deposits/redemptions so Max never serves a stale balance
	let boldBalance = $state<bigint | null>(null);
	let balanceRefresh = $state(0);

	$effect(() => {
		void balanceRefresh;
		const account = wallet.address;
		if (!account) {
			boldBalance = null;
			return;
		}
		let cancelled = false;
		readContract(wagmiConfig, {
			...getProtocolContract('BoldToken'),
			functionName: 'balanceOf',
			args: [account]
		})
			.then((balance) => {
				if (!cancelled) boldBalance = balance as bigint;
			})
			.catch((error) => {
				console.error('Failed to fetch BOLD balance:', error);
				if (!cancelled) boldBalance = null;
			});
		return () => {
			cancelled = true;
		};
	});

	// Preview states
	let depositPreview = $state<{
		sboldAmount: bigint;
		feeAmount: bigint;
		isFeeNegligible: boolean;
	} | null>(null);
	let redeemPreview = $state<{ boldAmount: bigint } | null>(null);

	const tabs = [
		{ id: 'deposit', label: 'Deposit' },
		{ id: 'redeem', label: 'Redeem' }
	];

	// Parsed amounts
	const depositValue = $derived(parseFloat(depositAmount) || 0);
	const redeemValue = $derived(parseFloat(redeemAmount) || 0);

	// parseEther throws on partial input (e.g. "1."), which would break the
	// reactive graph if called inside a $derived — parse defensively instead.
	function parseAmount(value: string): bigint {
		try {
			return parseEther(value);
		} catch {
			return 0n;
		}
	}

	// Validation
	const isValidDeposit = $derived(
		wallet.isConnected &&
		depositValue > 0 &&
		boldBalance !== null &&
		parseAmount(depositAmount) <= boldBalance
	);
	const isValidRedeem = $derived(
		wallet.isConnected &&
		redeemValue > 0 &&
		parseAmount(redeemAmount) <= sbold.sboldBalance
	);

	// Preview deposit when amount changes. Debounced (one RPC per pause, not per
	// keystroke) and cancellation-guarded so a slower earlier request can't
	// resolve after a newer one and show a stale preview.
	$effect(() => {
		const amount = parseAmount(depositAmount);
		if (depositValue <= 0 || amount === 0n) {
			depositPreview = null;
			return;
		}
		let cancelled = false;
		const timer = setTimeout(() => {
			previewSboldDeposit(amount)
				.then((preview) => {
					if (!cancelled && preview) {
						depositPreview = {
							sboldAmount: preview.sboldAmount,
							feeAmount: preview.feeAmount,
							isFeeNegligible: preview.isFeeNegligible
						};
					}
				})
				.catch((error) => {
					console.error('Failed to preview sBOLD deposit:', error);
					if (!cancelled) depositPreview = null;
				});
		}, 300);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	});

	// Preview redeem when amount changes (same debounce + cancellation guard).
	$effect(() => {
		const amount = parseAmount(redeemAmount);
		if (redeemValue <= 0 || amount === 0n) {
			redeemPreview = null;
			return;
		}
		let cancelled = false;
		const timer = setTimeout(() => {
			previewSboldRedeem(amount)
				.then((preview) => {
					if (!cancelled && preview) {
						redeemPreview = { boldAmount: preview.boldAmount };
					}
				})
				.catch((error) => {
					console.error('Failed to preview sBOLD redeem:', error);
					if (!cancelled) redeemPreview = null;
				});
		}, 300);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	});

	async function handleDeposit() {
		if (!wallet.address || !isValidDeposit) return;

		isSubmitting = true;
		startError = null;
		try {
			const request: SboldDepositRequest = {
				flowId: 'sboldDeposit',
				account: wallet.address,
				boldAmount: parseEther(depositAmount)
			};
			const flowDef = getSboldDepositFlowDefinition(request);
			await txContext.startFlow(request, flowDef);
			depositAmount = '';
			depositPreview = null;
			balanceRefresh += 1;
			sbold.fetchAll();
		} catch (error) {
			console.error('Failed to start deposit flow:', error);
			startError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}

	async function handleRedeem() {
		if (!wallet.address || !isValidRedeem) return;

		isSubmitting = true;
		startError = null;
		try {
			const request: SboldRedeemRequest = {
				flowId: 'sboldRedeem',
				account: wallet.address,
				sboldAmount: parseEther(redeemAmount)
			};
			const flowDef = getSboldRedeemFlowDefinition(request);
			await txContext.startFlow(request, flowDef);
			redeemAmount = '';
			redeemPreview = null;
			balanceRefresh += 1;
			sbold.fetchAll();
		} catch (error) {
			console.error('Failed to start redeem flow:', error);
			startError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}

</script>

<Screen title="sBOLD Vault" subtitle="Auto-compounding yield across all stability pools">
	<div class="sbold-container">
		{#if startError}
			<Alert variant="error" title="Transaction not started">{startError}</Alert>
		{/if}

		<!-- Position Overview -->
		<div class="position-card">
			<div class="position-header">
				<TokenIcon symbol="BOLD" size="lg" />
				<div class="position-info">
					<span class="position-title">Your sBOLD Position</span>
					<span class="position-subtitle">Managed by K3 Capital</span>
				</div>
			</div>

			<div class="position-stats">
				<div class="stat">
					<span class="stat-label">sBOLD Balance</span>
					<span class="stat-value">
						{#if sbold.positionLoading}
							<span class="loading">...</span>
						{:else if sbold.hasPosition}
							<Amount value={Number(sbold.sboldBalance) / 1e18} decimals={4} /> sBOLD
						{:else}
							—
						{/if}
					</span>
				</div>
				<div class="stat">
					<span class="stat-label">BOLD Value</span>
					<span class="stat-value">
						{#if sbold.positionLoading}
							<span class="loading">...</span>
						{:else if sbold.hasPosition}
							<Amount value={Number(sbold.boldValue) / 1e18} decimals={2} /> BOLD
						{:else}
							—
						{/if}
					</span>
				</div>
				<div class="stat">
					<span class="stat-label">Exchange Rate</span>
					<span class="stat-value">
						{#if sbold.statsLoading}
							<span class="loading">...</span>
						{:else}
							1 sBOLD = <Amount value={sbold.sboldRate} decimals={4} /> BOLD
						{/if}
					</span>
				</div>
				<div class="stat">
					<span class="stat-label">Current APR</span>
					<span class="stat-value apr">
						{#if sbold.statsLoading}
							<span class="loading">...</span>
						{:else if sbold.apr > 0}
							<Amount value={sbold.apr} decimals={1} suffix="%" />
						{:else}
							—
						{/if}
					</span>
				</div>
			</div>
		</div>

		<!-- Info Alert -->
		<Alert variant="info" title="Auto-compounding Vault">
			sBOLD automatically compounds yield from all stability pools. Deposit BOLD to receive
			sBOLD shares that appreciate in value over time. No manual compounding required.
		</Alert>

		<!-- Action Panel -->
		<div class="action-panel">
			<Tabs {tabs} bind:active={activeTab} />

			{#if activeTab === 'deposit'}
				<div class="action-content">
					<AmountInput
						bind:value={depositAmount}
						symbol="BOLD"
						label="Deposit Amount"
						maxValue={boldBalance !== null ? formatEther(boldBalance) : ''}
					/>

					{#if depositPreview && depositValue > 0}
						<div class="preview">
							<div class="preview-row">
								<span class="preview-label">You will receive</span>
								<span class="preview-value">
									~<Amount value={Number(depositPreview.sboldAmount) / 1e18} decimals={4} /> sBOLD
								</span>
							</div>
							{#if !depositPreview.isFeeNegligible && depositPreview.feeAmount > 0n}
								<div class="preview-row fee">
									<span class="preview-label">Entry Fee</span>
									<span class="preview-value">
										<Amount value={Number(depositPreview.feeAmount) / 1e18} decimals={4} /> BOLD
									</span>
								</div>
							{/if}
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
							onclick={handleDeposit}
							disabled={!isValidDeposit || isSubmitting}
						>
							{isSubmitting ? 'Processing...' : 'Deposit BOLD'}
						</Button>
					{/if}
				</div>
			{:else if activeTab === 'redeem'}
				<div class="action-content">
					<AmountInput
						bind:value={redeemAmount}
						symbol="sBOLD"
						label="Redeem Amount"
						maxValue={sbold.sboldBalance > 0n ? formatEther(sbold.sboldBalance) : ''}
					/>

					{#if redeemPreview && redeemValue > 0}
						<div class="preview">
							<div class="preview-row">
								<span class="preview-label">You will receive</span>
								<span class="preview-value">
									<Amount value={Number(redeemPreview.boldAmount) / 1e18} decimals={2} /> BOLD
								</span>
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
							onclick={handleRedeem}
							disabled={!isValidRedeem || isSubmitting}
						>
							{isSubmitting ? 'Processing...' : 'Redeem sBOLD'}
						</Button>
					{/if}
				</div>
			{/if}
		</div>
	</div>

	<!-- Transaction Modal -->
	<TxModal />
</Screen>

<style>
	.sbold-container {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
		max-width: 480px;
	}

	.position-card {
		display: flex;
		flex-direction: column;
		gap: var(--space-20);
		padding: var(--space-24);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.position-header {
		display: flex;
		align-items: center;
		gap: var(--space-16);
	}

	.position-info {
		display: flex;
		flex-direction: column;
	}

	.position-title {
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
	}

	.position-subtitle {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.position-stats {
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		gap: var(--space-16);
	}

	.stat {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.stat-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.stat-value {
		font-weight: var(--weight-medium);
	}

	.stat-value.apr {
		color: var(--color-positive);
		font-weight: var(--weight-semibold);
	}

	.loading {
		color: var(--color-content-alt);
	}

	.action-panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-20);
		padding: var(--space-24);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.action-content {
		display: flex;
		flex-direction: column;
		gap: var(--space-20);
	}

	.preview {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
		padding: var(--space-16);
		background-color: var(--color-surface-secondary);
		border-radius: var(--radius-md);
	}

	.preview-row {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}

	.preview-row.fee {
		color: var(--color-content-alt);
		font-size: var(--text-sm);
	}

	.preview-label {
		color: var(--color-content-alt);
	}

	.preview-value {
		font-weight: var(--weight-medium);
	}
</style>
