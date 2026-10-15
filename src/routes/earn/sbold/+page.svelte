<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Screen } from '#lib/components/layout/index.js';
	import { AmountInput } from '#lib/components/forms/index.js';
	import { Amount, TokenAmount, UpdateBox, ValueUpdate } from '#lib/components/display/index.js';
	import { Button, Tabs, TokenIcon, Alert } from '#lib/components/ui/index.js';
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
	import { readBoldBalance } from '#lib/web3/index.js';
	import { exceedsBalance, insufficientBalanceMessage } from '#lib/validation/balance.js';
	import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
	import { formatEther } from 'viem';
	import { parseDecimal, isInvalidNumber, INVALID_NUMBER_MESSAGE } from '#lib/utils/decimal.js';

	// Redirect if SBOLD is not enabled
	onMount(() => {
		if (!isSboldEnabled()) {
			goto(resolve('earn/'));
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

	// User's BOLD balance feeds the deposit Max button; refreshed after
	// deposits/redemptions so Max never serves a stale balance
	const boldBalance = new AsyncValue(
		() => {
			const account = wallet.address;
			return account ? () => readBoldBalance(account) : null;
		},
		{ label: 'fetch BOLD balance' }
	);

	const tabs = [
		{ id: 'deposit', label: 'Deposit' },
		{ id: 'redeem', label: 'Redeem' }
	];

	// What the user typed, parsed exactly; 0 when it isn't a number (the
	// field shows why, and nothing below accepts 0)
	const depositWei = $derived(parseDecimal(depositAmount) ?? 0n);
	const redeemWei = $derived(parseDecimal(redeemAmount) ?? 0n);

	// Previews follow the amount, one RPC per pause in typing rather than per
	// keystroke. The last preview stays up while the next one loads.
	const depositPreview = new AsyncValue(
		() => {
			const amount = depositWei;
			return amount > 0n ? () => previewSboldDeposit(amount) : null;
		},
		{ label: 'preview sBOLD deposit', debounce: 300, keepWhileLoading: true }
	);

	const redeemPreview = new AsyncValue(
		() => {
			const amount = redeemWei;
			return amount > 0n ? () => previewSboldRedeem(amount) : null;
		},
		{ label: 'preview sBOLD redeem', debounce: 300, keepWhileLoading: true }
	);

	// Validation
	// Needs a preview of this very amount, since the flow checks what the vault
	// gives at send time against it
	const isValidDeposit = $derived(
		wallet.isConnected &&
			depositWei > 0n &&
			boldBalance.current !== null &&
			depositWei <= boldBalance.current &&
			depositPreview.current?.boldAmount === depositWei
	);
	const isValidRedeem = $derived(
		wallet.isConnected &&
			redeemWei > 0n &&
			sbold.sboldBalance !== null &&
			redeemWei <= sbold.sboldBalance &&
			redeemPreview.current?.sboldAmount === redeemWei
	);

	// What a failed read left off the page; the figures it would have filled
	// show as "—"
	const loadError = $derived(
		sbold.positionUnavailable && sbold.statsUnavailable
			? "Couldn't load your sBOLD position or the vault's figures"
			: sbold.positionUnavailable
				? "Couldn't load your sBOLD position"
				: sbold.statsUnavailable
					? "Couldn't load the vault's figures"
					: null
	);

	async function handleDeposit() {
		const preview = depositPreview.current;
		if (!wallet.address || !isValidDeposit || !preview) return;

		isSubmitting = true;
		startError = null;
		try {
			const request: SboldDepositRequest = {
				flowId: 'sboldDeposit',
				account: wallet.address,
				boldAmount: depositWei,
				expectedSbold: preview.sboldAmount
			};
			const flowDef = getSboldDepositFlowDefinition(request);
			await txContext.startFlow(request, flowDef, {
				onSuccess: () => {
					depositAmount = '';
					boldBalance.refresh();
					sbold.fetchAll();
				}
			});
		} catch (error) {
			console.error('Failed to start deposit flow:', error);
			startError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}

	async function handleRedeem() {
		const preview = redeemPreview.current;
		if (!wallet.address || !isValidRedeem || !preview) return;

		isSubmitting = true;
		startError = null;
		try {
			const request: SboldRedeemRequest = {
				flowId: 'sboldRedeem',
				account: wallet.address,
				sboldAmount: redeemWei,
				expectedBold: preview.boldAmount
			};
			const flowDef = getSboldRedeemFlowDefinition(request);
			await txContext.startFlow(request, flowDef, {
				onSuccess: () => {
					redeemAmount = '';
					boldBalance.refresh();
					sbold.fetchAll();
				}
			});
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

		{#if loadError}
			<Alert variant="error" title={loadError}>
				<Button variant="secondary" size="sm" onclick={() => sbold.fetchAll()}>Retry</Button>
			</Alert>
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
						{#if sbold.hasPosition}
							<Amount value={sbold.sboldBalance} decimals={4} /> sBOLD
						{:else if sbold.positionLoading}
							<span class="loading">...</span>
						{:else}
							—
						{/if}
					</span>
				</div>
				<div class="stat">
					<span class="stat-label">BOLD Value</span>
					<span class="stat-value">
						{#if sbold.hasPosition}
							<Amount value={sbold.boldValue} decimals={2} /> BOLD
						{:else if sbold.positionLoading}
							<span class="loading">...</span>
						{:else}
							—
						{/if}
					</span>
				</div>
				<div class="stat">
					<span class="stat-label">Exchange Rate</span>
					<span class="stat-value">
						{#if sbold.sboldRate !== null}
							1 sBOLD = <Amount value={sbold.sboldRate} decimals={4} /> BOLD
						{:else if sbold.statsLoading}
							<span class="loading">...</span>
						{:else}
							—
						{/if}
					</span>
				</div>
				<div class="stat">
					<span class="stat-label">Current APR</span>
					<span class="stat-value apr">
						{#if sbold.apr !== null}
							<Amount value={sbold.apr} decimals={1} suffix="%" />
						{:else if sbold.statsLoading}
							<span class="loading">...</span>
						{:else}
							—
						{/if}
					</span>
				</div>
			</div>
		</div>

		<!-- Info Alert -->
		<Alert variant="info" title="Auto-compounding Vault">
			sBOLD automatically compounds yield from all stability pools. Deposit BOLD to receive sBOLD
			shares that appreciate in value over time. No manual compounding required.
		</Alert>

		<!-- Action Panel -->
		<div class="action-panel">
			<Tabs {tabs} bind:active={activeTab} panelId="sbold-panel" />

			{#if activeTab === 'deposit'}
				<div
					class="action-content"
					id="sbold-panel"
					role="tabpanel"
					aria-labelledby="sbold-panel-tab-{activeTab}"
				>
					<AmountInput
						bind:value={depositAmount}
						symbol="BOLD"
						label="Deposit Amount"
						maxValue={boldBalance.current !== null ? formatEther(boldBalance.current) : ''}
						error={isInvalidNumber(depositAmount)
							? INVALID_NUMBER_MESSAGE
							: exceedsBalance(depositWei, boldBalance.current)
								? insufficientBalanceMessage('BOLD')
								: ''}
					/>

					{#if depositPreview.failed && depositWei > 0n}
						<div class="preview">
							<div class="preview-row">
								<span class="preview-label">You will receive</span>
								<span class="preview-value">Preview unavailable</span>
							</div>
						</div>
					{:else if depositPreview.current && depositWei > 0n}
						{@const preview = depositPreview.current}
						<UpdateBox>
							<ValueUpdate label="You will receive">
								{#snippet after()}
									<Amount value={preview.sboldAmount} decimals={4} prefix="~" suffix=" sBOLD" />
								{/snippet}
							</ValueUpdate>
							{#if !preview.isFeeNegligible && preview.feeAmount > 0n}
								<ValueUpdate label="Entry Fee">
									{#snippet after()}
										<Amount value={preview.feeAmount} decimals={4} suffix=" BOLD" />
									{/snippet}
								</ValueUpdate>
							{/if}
							<ValueUpdate label="sBOLD Balance">
								{#snippet before()}
									<Amount value={sbold.sboldBalance} decimals={4} suffix=" sBOLD" />
								{/snippet}
								{#snippet after()}
									<Amount
										value={sbold.sboldBalance === null
											? null
											: sbold.sboldBalance + preview.sboldAmount}
										decimals={4}
										prefix="~"
										suffix=" sBOLD"
									/>
								{/snippet}
							</ValueUpdate>
							<ValueUpdate label="BOLD Value">
								{#snippet before()}
									<Amount value={sbold.boldValue} decimals={2} suffix=" BOLD" />
								{/snippet}
								{#snippet after()}
									<Amount
										value={sbold.boldValue === null
											? null
											: sbold.boldValue + preview.boldAmount - preview.feeAmount}
										decimals={2}
										prefix="~"
										suffix=" BOLD"
									/>
								{/snippet}
							</ValueUpdate>
						</UpdateBox>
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
				<div
					class="action-content"
					id="sbold-panel"
					role="tabpanel"
					aria-labelledby="sbold-panel-tab-{activeTab}"
				>
					<AmountInput
						bind:value={redeemAmount}
						symbol="sBOLD"
						label="Redeem Amount"
						maxValue={sbold.sboldBalance ? formatEther(sbold.sboldBalance) : ''}
						error={isInvalidNumber(redeemAmount)
							? INVALID_NUMBER_MESSAGE
							: exceedsBalance(redeemWei, sbold.sboldBalance)
								? insufficientBalanceMessage('sBOLD')
								: ''}
					/>

					{#if redeemPreview.failed && redeemWei > 0n}
						<div class="preview">
							<div class="preview-row">
								<span class="preview-label">You will receive</span>
								<span class="preview-value">Preview unavailable</span>
							</div>
						</div>
					{:else if redeemPreview.current && redeemWei > 0n}
						{@const preview = redeemPreview.current}
						<UpdateBox>
							<ValueUpdate label="You will receive">
								{#snippet after()}
									<Amount value={preview.boldAmount} decimals={2} suffix=" BOLD" />
								{/snippet}
							</ValueUpdate>
							<ValueUpdate label="sBOLD Balance">
								{#snippet before()}
									<Amount value={sbold.sboldBalance} decimals={4} suffix=" sBOLD" />
								{/snippet}
								{#snippet after()}
									<Amount
										value={sbold.sboldBalance === null
											? null
											: sbold.sboldBalance - preview.sboldAmount}
										decimals={4}
										suffix=" sBOLD"
									/>
								{/snippet}
							</ValueUpdate>
							<ValueUpdate label="BOLD Value">
								{#snippet before()}
									<Amount value={sbold.boldValue} decimals={2} suffix=" BOLD" />
								{/snippet}
								{#snippet after()}
									<Amount
										value={sbold.boldValue === null ? null : sbold.boldValue - preview.boldAmount}
										decimals={2}
										prefix="~"
										suffix=" BOLD"
									/>
								{/snippet}
							</ValueUpdate>
						</UpdateBox>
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
		color: var(--color-positive-text);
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

	.preview-label {
		color: var(--color-content-alt);
	}

	.preview-value {
		font-weight: var(--weight-medium);
	}
</style>
