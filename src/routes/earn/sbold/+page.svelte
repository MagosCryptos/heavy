<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Screen, ConnectWalletButton } from '#lib/components/layout/index.js';
	import { AmountInput } from '#lib/components/forms/index.js';
	import { Amount, UpdateBox, ValueUpdate } from '#lib/components/display/index.js';
	import { Button, Tabs, tabPanel, TokenIcon, Alert } from '#lib/components/ui/index.js';
	import { wallet, sbold } from '#lib/state/index.js';
	import { isSboldEnabled } from '#lib/state/deployment/deployment.js';
	import {
		valueOfSboldDepositPreview,
		valueOfSboldRedeemPreview
	} from '#lib/state/earn/sboldPreviews.svelte.js';
	import {
		getFlowContext,
		type SboldDepositRequest,
		type SboldRedeemRequest
	} from '#lib/state/transactions/index.js';
	import { Web3FlowSubmit } from '#lib/web3state/index.js';
	import { exceedsBalance, insufficientBalanceMessage } from '#lib/state/account/balanceChecks.js';
	import { formatEther } from 'viem';
	import { parseDecimal, isInvalidNumber, INVALID_NUMBER_MESSAGE } from '#lib/utils/decimal.js';

	const flowContext = getFlowContext();

	// Redirect if SBOLD is not enabled
	onMount(() => {
		if (!isSboldEnabled()) {
			goto(resolve('earn/'));
		}
	});

	let activeTab = $state('deposit');
	const panelId = $props.id();
	let depositAmount = $state('');
	let redeemAmount = $state('');
	const submit = new Web3FlowSubmit();

	// The wallet's BOLD (`wallet.boldBalance`) feeds the deposit Max button; it
	// is read again after deposits and redemptions, so Max never serves a
	// stale balance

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
	const depositPreview = valueOfSboldDepositPreview(() => depositWei);
	const redeemPreview = valueOfSboldRedeemPreview(() => redeemWei);

	// Validation
	// Needs a preview of this very amount, since the flow checks what the vault
	// gives at send time against it
	const isValidDeposit = $derived(
		wallet.isConnected &&
			depositWei > 0n &&
			wallet.boldBalance !== null &&
			depositWei <= wallet.boldBalance &&
			!sbold.closed &&
			depositPreview.current?.boldAmount === depositWei
	);
	const isValidRedeem = $derived(
		wallet.isConnected &&
			redeemWei > 0n &&
			sbold.sboldBalance !== null &&
			redeemWei <= sbold.sboldBalance &&
			sbold.redeemable !== null &&
			redeemWei <= sbold.redeemable &&
			redeemPreview.current?.sboldAmount === redeemWei
	);
	// The vault redeems less than the account holds: nothing while it is paused
	// or holds more unswapped collateral than its limit, and only what its BOLD
	// covers otherwise. The value shown is the vault's valuation either way.
	const heldBack = $derived(
		sbold.hasPosition &&
			sbold.redeemable !== null &&
			sbold.sboldBalance !== null &&
			sbold.redeemable < sbold.sboldBalance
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
		const account = wallet.address;
		if (!account || !isValidDeposit || !preview) return;

		await submit.run('deposit', async () => {
			const request: SboldDepositRequest = {
				recipeId: 'sboldDeposit',
				account,
				boldAmount: depositWei,
				expectedSbold: preview.sboldAmount
			};
			await flowContext.start(request, {
				onSuccess: () => {
					depositAmount = '';
				}
			});
		});
	}

	async function handleRedeem() {
		const preview = redeemPreview.current;
		const account = wallet.address;
		if (!account || !isValidRedeem || !preview) return;

		await submit.run('redeem', async () => {
			const request: SboldRedeemRequest = {
				recipeId: 'sboldRedeem',
				account,
				sboldAmount: redeemWei,
				expectedBold: preview.boldAmount
			};
			await flowContext.start(request, {
				onSuccess: () => {
					redeemAmount = '';
				}
			});
		});
	}
</script>

<Screen
	theme="earn"
	width="form"
	title="sBOLD Vault"
	subtitle="Auto-compounding yield across all stability pools"
>
	<div class="sbold-container">
		{#if submit.error}
			<Alert variant="error" title="Transaction not started">{submit.error}</Alert>
		{/if}

		{#if loadError}
			<Alert variant="error" title={loadError}>
				<Button variant="secondary" size="sm" onclick={() => sbold.refresh()}>Retry</Button>
			</Alert>
		{/if}

		{#if sbold.closed}
			<Alert variant="warning" title="The vault takes no deposits or redemptions right now">
				It takes none while it is paused, while it holds more collateral from liquidations than its
				limit, or while it can't price that collateral.
				{#if sbold.hasPosition}
					The BOLD value below is what your sBOLD is worth by the vault's own figures.
				{/if}
			</Alert>
		{:else if heldBack}
			{#if sbold.redeemable === 0n}
				<Alert variant="warning" title="The vault is not paying out right now">
					It redeems no sBOLD while it is paused, while it holds more collateral from liquidations
					than its limit, or while it can't price that collateral. The BOLD value below is what your
					sBOLD is worth by the vault's own figures.
				</Alert>
			{:else}
				<Alert variant="warning" title="The vault pays out only part of your sBOLD right now">
					It holds less BOLD than your sBOLD is worth, and redeems at most
					<Amount value={sbold.redeemable} decimals={4} rounding="down" /> sBOLD of yours until it has
					swapped its collateral back to BOLD.
				</Alert>
			{/if}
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
							<Amount value={sbold.sboldBalance} decimals={4} rounding="down" /> sBOLD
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
					<span class="stat-label">APR (1d avg)</span>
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
			<Tabs {tabs} bind:active={activeTab} {panelId} />

			{#if activeTab === 'deposit'}
				<div class="action-content" {...tabPanel(panelId, activeTab)}>
					<AmountInput
						bind:value={depositAmount}
						symbol="BOLD"
						label="Deposit Amount"
						maxValue={wallet.boldBalance !== null ? formatEther(wallet.boldBalance) : ''}
						error={isInvalidNumber(depositAmount)
							? INVALID_NUMBER_MESSAGE
							: exceedsBalance(depositWei, wallet.boldBalance)
								? insufficientBalanceMessage('BOLD')
								: ''}
					/>

					{#if depositPreview.error && depositWei > 0n}
						<div class="preview">
							<div class="preview-row">
								<span class="preview-label">You will receive</span>
								<span class="preview-value">Preview unavailable</span>
							</div>
						</div>
					{:else if depositPreview.current && depositWei > 0n}
						{const preview = $derived(depositPreview.current)}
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
									<Amount value={sbold.sboldBalance} decimals={4} rounding="down" suffix=" sBOLD" />
								{/snippet}
								{#snippet after()}
									<Amount
										value={sbold.sboldBalance === null
											? null
											: sbold.sboldBalance + preview.sboldAmount}
										decimals={4}
										rounding="down"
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
						<ConnectWalletButton />
					{:else}
						<Button
							variant="primary"
							size="lg"
							onclick={handleDeposit}
							disabled={!isValidDeposit || submit.isSubmitting}
						>
							{submit.isSubmitting ? 'Processing...' : 'Deposit BOLD'}
						</Button>
					{/if}
				</div>
			{:else if activeTab === 'redeem'}
				<div class="action-content" {...tabPanel(panelId, activeTab)}>
					<AmountInput
						bind:value={redeemAmount}
						symbol="sBOLD"
						label="Redeem Amount"
						maxValue={sbold.redeemable ? formatEther(sbold.redeemable) : ''}
						error={isInvalidNumber(redeemAmount)
							? INVALID_NUMBER_MESSAGE
							: exceedsBalance(redeemWei, sbold.sboldBalance)
								? insufficientBalanceMessage('sBOLD')
								: exceedsBalance(redeemWei, sbold.redeemable)
									? 'More than the vault redeems right now'
									: ''}
					/>

					{#if redeemPreview.error && redeemWei > 0n}
						<div class="preview">
							<div class="preview-row">
								<span class="preview-label">You will receive</span>
								<span class="preview-value">Preview unavailable</span>
							</div>
						</div>
					{:else if redeemPreview.current && redeemWei > 0n}
						{const preview = $derived(redeemPreview.current)}
						<UpdateBox>
							<ValueUpdate label="You will receive">
								{#snippet after()}
									<Amount value={preview.boldAmount} decimals={2} suffix=" BOLD" />
								{/snippet}
							</ValueUpdate>
							<ValueUpdate label="sBOLD Balance">
								{#snippet before()}
									<Amount value={sbold.sboldBalance} decimals={4} rounding="down" suffix=" sBOLD" />
								{/snippet}
								{#snippet after()}
									<Amount
										value={sbold.sboldBalance === null
											? null
											: sbold.sboldBalance - preview.sboldAmount}
										decimals={4}
										rounding="down"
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
										value={sbold.valueAfterRedeem(preview.sboldAmount)}
										decimals={2}
										prefix="~"
										suffix=" BOLD"
									/>
								{/snippet}
							</ValueUpdate>
						</UpdateBox>
					{/if}

					{#if !wallet.isConnected}
						<ConnectWalletButton />
					{:else}
						<Button
							variant="primary"
							size="lg"
							onclick={handleRedeem}
							disabled={!isValidRedeem || submit.isSubmitting}
						>
							{submit.isSubmitting ? 'Processing...' : 'Redeem sBOLD'}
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
