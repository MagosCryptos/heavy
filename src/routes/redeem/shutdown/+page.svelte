<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import { resolve } from '$app/paths';
	import { Screen } from '#lib/components/layout/index.js';
	import { AmountInput } from '#lib/components/forms/index.js';
	import { Amount } from '#lib/components/display/index.js';
	import { Button, Alert, Tabs } from '#lib/components/ui/index.js';
	import { TxModal } from '#lib/components/transactions/index.js';
	import { TroveSelectionTable } from '#lib/components/redemption/index.js';
	import { wallet, prices, shutdown } from '#lib/stores/index.js';
	import {
		txContext,
		getUrgentRedemptionFlowDefinition,
		fetchRedeemableTroves,
		addICRToTroves,
		selectOptimalTroves,
		effectiveRedeemable,
		calculateRedemptionOutput,
		calculateMinCollateral,
		MAX_REDEEMABLE_TROVES,
		type UrgentRedemptionRequest
	} from '#lib/transactions/index.js';
	import { readBoldBalance } from '#lib/web3/index.js';
	import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
	import { formatEther } from 'viem';
	import { parseDecimal, isInvalidNumber, INVALID_NUMBER_MESSAGE } from '#lib/utils/decimal.js';

	// Display names per collateral symbol
	const DISPLAY_SYMBOLS: Record<string, string> = {
		ETH: 'ETH',
		WSTETH: 'wstETH',
		RETH: 'rETH'
	};

	// --- Branch selection across shutdown branches
	let selectedBranchId = $state<number | null>(null);
	const activeBranch = $derived(
		shutdown.branchesInShutdown.find((b) => b.branchId === selectedBranchId) ??
			shutdown.branchesInShutdown[0] ??
			null
	);
	const branchTabs = $derived(
		shutdown.branchesInShutdown.map((b) => ({
			id: String(b.branchId),
			label: DISPLAY_SYMBOLS[b.symbol] ?? b.symbol
		}))
	);
	const displaySymbol = $derived(
		activeBranch ? (DISPLAY_SYMBOLS[activeBranch.symbol] ?? activeBranch.symbol) : ''
	);
	// The ETH branch's collateral token is WETH, and urgent redemption sends
	// it as-is, so the payout is WETH rather than native ETH
	const payoutSymbol = $derived(activeBranch?.symbol === 'ETH' ? 'WETH' : displaySymbol);

	function handleBranchChange(tabId: string) {
		selectedBranchId = Number(tabId);
		// Branch switch resets any manual selection
		selected.clear();
		isManualMode = false;
	}

	// --- Form state
	let redeemAmount = $state('');
	let slippagePercent = $state(1);
	let isManualMode = $state(false);
	// Manual-mode trove picks; the selection table adds and removes in place.
	const selected = new SvelteSet<bigint>();
	let isSubmitting = $state(false);
	let submitError = $state('');

	// What the user typed, parsed exactly; 0 when it isn't a number (the
	// field shows why, and nothing below accepts 0)
	function parseAmount(value: string): bigint {
		return parseDecimal(value) ?? 0n;
	}

	// Slippage as an 18-dec fraction; the input is clamped well below 100% —
	// at 100% the floor would be 0 and the flow's guard refuses to submit
	const slippageClamped = $derived(Math.min(Math.max(slippagePercent || 0, 0.1), 5));
	const slippagePct = $derived(BigInt(Math.round(slippageClamped * 100)) * 10n ** 14n);

	// --- Periodic refresh (12s, reference-frontend parity)
	const REFRESH_MS = 12_000;

	$effect(() => {
		const interval = setInterval(() => {
			boldBalance.refresh();
			redeemable.refresh();
		}, REFRESH_MS);
		return () => clearInterval(interval);
	});

	// --- User's BOLD balance gates submission and feeds the Max button
	const boldBalance = new AsyncValue(
		() => {
			const account = wallet.address;
			return account ? () => readBoldBalance(account) : null;
		},
		{ label: 'fetch BOLD balance' }
	);

	// --- Redeemable troves of the active branch. A refresh keeps the list
	// until the new one lands (and keeps it if the refresh fails); a branch
	// switch clears it, so one branch's troves are never offered for
	// selection under another branch's tab.
	const redeemable = new AsyncValue(
		() => {
			const branchId = activeBranch?.branchId;
			return branchId === undefined ? null : () => fetchRedeemableTroves(branchId);
		},
		{ label: 'fetch redeemable troves' }
	);
	const redeemableTroves = $derived(redeemable.current ?? []);
	const trovesState = $derived(
		redeemable.loading ? 'loading' : redeemable.failed ? 'error' : 'idle'
	);

	// --- Prices: raw bigint for the math, formatted for USD display
	const rawPrice = $derived(activeBranch ? (prices.getRawPrice(activeBranch.symbol) ?? 0n) : 0n);
	const usdPrice = $derived(activeBranch ? (prices.getPrice(activeBranch.symbol) ?? 0) : 0);

	// --- Selection math
	const trovesWithICR = $derived(addICRToTroves(redeemableTroves, rawPrice));
	const requestedAmount = $derived(parseAmount(redeemAmount));

	const selection = $derived.by(() => {
		if (!isManualMode) {
			return selectOptimalTroves(trovesWithICR, requestedAmount, rawPrice);
		}
		// Manual mode: totals recomputed from the checked troves
		const selectedTroves = trovesWithICR.filter((t) => selected.has(t.troveId));
		let totalDebt = 0n;
		let totalColl = 0n;
		let totalRedeemable = 0n;
		for (const trove of selectedTroves) {
			totalDebt += trove.debt;
			totalColl += trove.coll;
			totalRedeemable += effectiveRedeemable(trove, rawPrice);
		}
		const isAmountCapped = totalRedeemable < requestedAmount;
		return {
			selectedTroves,
			totalDebt,
			totalColl,
			actualBoldToRedeem: isAmountCapped ? totalRedeemable : requestedAmount,
			isAmountCapped
		};
	});

	const output = $derived(
		calculateRedemptionOutput(selection.selectedTroves, selection.actualBoldToRedeem, rawPrice)
	);
	const minCollateral = $derived(calculateMinCollateral(output.collateral, slippagePct));

	function enterManualMode() {
		// Seed the manual selection from the current auto selection
		selected.clear();
		for (const trove of selection.selectedTroves) selected.add(trove.troveId);
		isManualMode = true;
	}

	function exitManualMode() {
		isManualMode = false;
		selected.clear();
	}

	// --- Display values
	const actualBoldDisplay = $derived(Number(formatEther(selection.actualBoldToRedeem)));
	const collateralDisplay = $derived(Number(formatEther(output.collateral)));
	const bonusDisplay = $derived(Number(formatEther(output.bonus)));
	const minCollateralDisplay = $derived(Number(formatEther(minCollateral)));

	// --- Validation
	const insufficientBalance = $derived(
		wallet.isConnected &&
			boldBalance.current !== null &&
			selection.actualBoldToRedeem > boldBalance.current
	);

	const isValidRedeem = $derived(
		wallet.isConnected &&
			activeBranch !== null &&
			selection.selectedTroves.length > 0 &&
			selection.actualBoldToRedeem > 0n &&
			minCollateral > 0n &&
			rawPrice > 0n &&
			boldBalance.current !== null &&
			selection.actualBoldToRedeem <= boldBalance.current
	);

	async function handleRedeem() {
		if (!wallet.address || !isValidRedeem || !activeBranch) return;

		isSubmitting = true;
		submitError = '';
		try {
			const request: UrgentRedemptionRequest = {
				flowId: 'urgentRedemption',
				account: wallet.address,
				branchId: activeBranch.branchId,
				boldAmount: selection.actualBoldToRedeem,
				troveIds: selection.selectedTroves.map((t) => t.troveId),
				minCollateral
			};
			await txContext.startFlow(request, getUrgentRedemptionFlowDefinition(request), {
				onSuccess: () => {
					redeemAmount = '';
					selected.clear();
					isManualMode = false;
					boldBalance.refresh();
					redeemable.refresh();
				}
			});
		} catch (error) {
			console.error('Failed to start urgent redemption flow:', error);
			submitError =
				error instanceof Error
					? error.message
					: 'Failed to start the redemption. Please try again.';
		} finally {
			isSubmitting = false;
		}
	}
</script>

<Screen
	title="Shutdown Redemption"
	subtitle="Redeem BOLD against troves on a shutdown branch — 2% collateral bonus, no fee"
>
	<div class="urgent-container">
		{#if shutdown.branchesInShutdown.length === 0}
			{#if shutdown.loading && shutdown.branchStatuses.length === 0}
				<span class="hint">Checking branch status…</span>
			{:else}
				<Alert variant="info" title="No Branches in Shutdown Mode">
					Shutdown redemptions are only available while a collateral branch is shut down. All
					branches are currently active — use <a href={resolve('redeem/')}>standard redemptions</a> instead.
				</Alert>
			{/if}
		{:else}
			{#if branchTabs.length > 1}
				<Tabs
					tabs={branchTabs}
					active={String(activeBranch?.branchId ?? '')}
					onchange={handleBranchChange}
				/>
			{/if}

			<AmountInput
				bind:value={redeemAmount}
				symbol="BOLD"
				label="Redeem Amount"
				maxValue={boldBalance.current !== null ? formatEther(boldBalance.current) : ''}
				error={isInvalidNumber(redeemAmount)
					? INVALID_NUMBER_MESSAGE
					: insufficientBalance
						? 'Insufficient BOLD balance'
						: ''}
			/>

			{#if trovesState === 'error' && redeemableTroves.length === 0}
				<Alert variant="warning" title="Troves Unavailable">
					The redeemable troves of this branch could not be fetched. Redemptions are disabled until
					the list is available.
				</Alert>
			{:else if redeemableTroves.length === 0 && trovesState === 'loading'}
				<span class="hint">Loading redeemable troves…</span>
			{:else if redeemableTroves.length === 0}
				<Alert variant="info" title="Nothing to Redeem">
					No troves with outstanding debt were found on the {displaySymbol} branch.
				</Alert>
			{/if}

			{#if selection.isAmountCapped && requestedAmount > 0n && redeemableTroves.length > 0}
				<Alert variant="info" title="Amount Capped">
					Only <Amount value={actualBoldDisplay} decimals={2} /> BOLD can be redeemed against the
					{redeemableTroves.length} redeemable troves currently fetched (up to
					{MAX_REDEEMABLE_TROVES}). The remainder can be redeemed in a follow-up transaction.
				</Alert>
			{/if}

			{#if requestedAmount > 0n && selection.selectedTroves.length > 0}
				<div class="summary">
					<h3 class="summary-title">Redemption Summary</h3>

					<div class="summary-row">
						<span class="summary-label">BOLD redeemed</span>
						<span class="summary-value"><Amount value={actualBoldDisplay} decimals={2} /> BOLD</span
						>
					</div>

					<div class="summary-row">
						<span class="summary-label">You will receive</span>
						<span class="summary-value">
							<Amount value={collateralDisplay} decimals={6} />
							{payoutSymbol}
							<span class="summary-usd">${(collateralDisplay * usdPrice).toFixed(2)}</span>
						</span>
					</div>

					<div class="summary-row">
						<span class="summary-label">Included 2% bonus</span>
						<span class="summary-value">
							<Amount value={bonusDisplay} decimals={6} />
							{payoutSymbol}
						</span>
					</div>

					<div class="summary-row">
						<span class="summary-label">
							Minimum received ({slippageClamped}% slippage)
						</span>
						<span class="summary-value">
							<Amount value={minCollateralDisplay} decimals={6} />
							{payoutSymbol}
						</span>
					</div>

					<div class="summary-row">
						<span class="summary-label">Troves redeemed against</span>
						<span class="summary-value">{selection.selectedTroves.length}</span>
					</div>

					{#if payoutSymbol === 'WETH'}
						<span class="summary-note">
							WETH is wrapped ether: an ERC-20 token worth the same as ETH.
						</span>
					{/if}
				</div>
			{/if}

			<div class="settings-row">
				<label class="setting">
					<span class="setting-label">Max slippage</span>
					<span class="setting-control">
						<input type="number" min="0.1" max="5" step="0.1" bind:value={slippagePercent} />
						<span class="setting-unit">%</span>
					</span>
				</label>

				<label class="setting">
					<span class="setting-label">Select troves manually</span>
					<input
						type="checkbox"
						checked={isManualMode}
						onchange={() => (isManualMode ? exitManualMode() : enterManualMode())}
					/>
				</label>
			</div>

			{#if isManualMode}
				<TroveSelectionTable
					troves={trovesWithICR}
					price={rawPrice}
					symbol={displaySymbol}
					{selected}
				/>
			{/if}

			{#if submitError}
				<Alert variant="error" title="Redemption Not Started">
					{submitError}
				</Alert>
			{/if}

			{#if !wallet.isConnected}
				<Button variant="primary" size="lg" onclick={() => wallet.connect()}>Connect Wallet</Button>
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
		{/if}

		<TxModal />
	</div>
</Screen>

<style>
	.urgent-container {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
		max-width: 640px;
	}

	.hint {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.summary {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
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

	.summary-row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: var(--space-12);
	}

	.summary-label {
		color: var(--color-content-alt);
	}

	.summary-value {
		font-weight: var(--weight-medium);
	}

	.summary-usd {
		margin-left: var(--space-8);
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.summary-note {
		font-size: var(--text-xs);
		color: var(--color-content-alt);
	}

	.settings-row {
		display: flex;
		gap: var(--space-24);
		flex-wrap: wrap;
	}

	.setting {
		display: flex;
		align-items: center;
		gap: var(--space-12);
	}

	.setting-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.setting-control {
		display: flex;
		align-items: center;
		gap: var(--space-4);
	}

	.setting-control input[type='number'] {
		width: 72px;
		padding: var(--space-4) var(--space-8);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		background-color: var(--color-surface);
		color: var(--color-content);
		font-size: var(--text-sm);
	}

	.setting-unit {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}
</style>
