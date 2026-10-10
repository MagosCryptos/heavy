<script lang="ts">
	import { resolve } from '$app/paths';
	import { Screen } from '#lib/components/layout/index.js';
	import { AmountInput } from '#lib/components/forms/index.js';
	import { Amount, TokenAmount } from '#lib/components/display/index.js';
	import { Button, TokenIcon, Alert, Slider } from '#lib/components/ui/index.js';
	import { wallet, prices, shutdown } from '#lib/stores/index.js';
	import {
		txContext,
		getRedeemBoldFlowDefinition,
		simulateRedemption,
		redemptionRateToPercent,
		getTruncatedAmount,
		REDEMPTION_MAX_ITERATIONS_PER_COLL,
		REDEMPTION_SLIPPAGE_TOLERANCE,
		type RedeemBoldRequest,
		type RedemptionSimulation
	} from '#lib/transactions/index.js';
	import { readBoldBalance } from '#lib/web3/index.js';
	import { BRANCHES } from '#lib/web3/env.js';
	import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
	import { formatEther } from 'viem';
	import {
		parseDecimal,
		toFloat,
		isInvalidNumber,
		INVALID_NUMBER_MESSAGE
	} from '#lib/utils/decimal.js';
	import { poll } from '#lib/utils/poll.js';

	// Names of the tokens a redemption pays out, per collateral symbol. The
	// ETH branch's collateral token is WETH, and redemptions transfer that
	// token as-is: nothing unwraps it to native ETH.
	const PAYOUT_SYMBOLS: Record<string, string> = {
		ETH: 'WETH',
		WSTETH: 'wstETH',
		RETH: 'rETH'
	};

	let redeemAmount = $state('');
	let maxIterationsPerCollateral = $state(REDEMPTION_MAX_ITERATIONS_PER_COLL);
	let isSubmitting = $state(false);
	let showAdvanced = $state(false);

	// What the user typed, parsed exactly; 0 when it isn't a number (the
	// field shows why, and nothing below accepts 0)
	function parseAmount(value: string): bigint {
		return parseDecimal(value) ?? 0n;
	}
	const redeemValue = $derived(toFloat(parseAmount(redeemAmount)));

	// The quote (simulation + balance) is refreshed while the page is open so
	// a delayed submit doesn't carry a stale fee/floors; matches the reference
	// frontend's refetch interval
	const QUOTE_REFRESH_MS = 12_000;
	let refreshTick = $state(0);

	$effect(() =>
		poll(() => {
			refreshTick += 1;
			boldBalance.refresh();
		}, QUOTE_REFRESH_MS)
	);

	// User's BOLD balance gates submission and feeds the Max button
	const boldBalance = new AsyncValue(
		() => {
			const account = wallet.address;
			return account ? () => readBoldBalance(account) : null;
		},
		{ label: 'fetch BOLD balance' }
	);

	// Redemption simulation via RedemptionHelper.truncateRedemption:
	// routing across branches, effective fee, and truncation. The quote
	// records the inputs it was computed for; `simulation` only exposes it
	// while those inputs are still current, so a submit can never pair a new
	// amount with floors and fee from an older simulation.
	interface Quote {
		amount: bigint;
		iterations: number;
		result: RedemptionSimulation;
	}
	let quote = $state<Quote | null>(null);
	let simulationState = $state<'idle' | 'loading' | 'error'>('idle');
	let simulationSeq = 0;
	let appliedSeq = 0;

	$effect(() => {
		void refreshTick;
		const amount = parseAmount(redeemAmount);
		const iterations = maxIterationsPerCollateral;
		const seq = ++simulationSeq;

		if (amount === 0n) {
			quote = null;
			simulationState = 'idle';
			return;
		}

		simulationState = 'loading';
		const timer = setTimeout(async () => {
			try {
				const result = await simulateRedemption(amount, iterations);
				// Accept any result that is fresher than the applied quote and
				// still matches the current inputs — a slow response can
				// outlive the next 12s refresh tick and remain perfectly valid
				if (
					seq > appliedSeq &&
					amount === parseAmount(redeemAmount) &&
					iterations === maxIterationsPerCollateral
				) {
					appliedSeq = seq;
					quote = { amount, iterations, result };
					simulationState = 'idle';
				}
			} catch (error) {
				console.error('Redemption simulation failed:', error);
				if (seq === simulationSeq) {
					quote = null;
					simulationState = 'error';
				}
			}
		}, 300);

		return () => clearTimeout(timer);
	});

	const simulation = $derived(
		quote !== null &&
			quote.amount === parseAmount(redeemAmount) &&
			quote.iterations === maxIterationsPerCollateral
			? quote.result
			: null
	);

	const feePercent = $derived(simulation ? redemptionRateToPercent(simulation.feePct) : null);
	const feeBold = $derived(
		simulation
			? Number(formatEther((simulation.truncatedBold * simulation.feePct) / 10n ** 18n))
			: 0
	);

	// When the iteration limit truncates the redemption, cap the submitted
	// amount at truncatedBold — the simulated fee and floors are only valid
	// for that amount, and on-chain the fee rate is charged on the ATTEMPTED
	// amount. The dust threshold absorbs wei-level rounding.
	const truncatedAmount = $derived(
		simulation !== null
			? getTruncatedAmount(parseAmount(redeemAmount), simulation.truncatedBold)
			: null
	);
	const isTruncated = $derived(truncatedAmount !== null);
	const submitAmount = $derived(truncatedAmount ?? parseAmount(redeemAmount));

	// truncateRedemption returns truncatedBold = 0 (with empty or all-zero
	// collateral) when no branch has anything redeemable — distinct from an
	// iteration-limit cap, which more iterations could raise
	const nothingRedeemable = $derived(
		simulation !== null && (simulation.collRedeemed.length === 0 || simulation.truncatedBold === 0n)
	);
	const truncatedBoldDisplay = $derived(
		simulation ? Number(formatEther(simulation.truncatedBold)) : 0
	);

	const collateralReceived = $derived(
		simulation === null
			? []
			: BRANCHES.map((branch, i) => {
					const amount = Number(formatEther(simulation!.collRedeemed[i] ?? 0n));
					const price = prices.getPrice(branch.symbol) ?? 0;
					return {
						symbol: PAYOUT_SYMBOLS[branch.symbol] ?? branch.symbol,
						amount,
						value: amount * price
					};
				})
	);

	const totalReceivedValue = $derived(
		collateralReceived.reduce((sum, coll) => sum + coll.value, 0)
	);

	// Large redemption warning threshold (100,000 BOLD)
	const LARGE_REDEMPTION_THRESHOLD = 100000;
	const isLargeRedemption = $derived(redeemValue >= LARGE_REDEMPTION_THRESHOLD);

	const insufficientBalance = $derived(
		wallet.isConnected && boldBalance.current !== null && submitAmount > boldBalance.current
	);

	// Validation: the simulation provides the slippage floors, so it must
	// have loaded (for the current inputs) before a redemption can be
	// submitted, it must have found something redeemable, and the user must
	// hold the BOLD being sent
	const isValidRedeem = $derived(
		wallet.isConnected &&
			simulation !== null &&
			simulation.collRedeemed.length > 0 &&
			submitAmount > 0n &&
			boldBalance.current !== null &&
			submitAmount <= boldBalance.current
	);

	let submitError = $state('');

	async function handleRedeem() {
		if (!wallet.address || !isValidRedeem || !simulation) return;

		isSubmitting = true;
		submitError = '';
		try {
			const request: RedeemBoldRequest = {
				flowId: 'redeemBold',
				account: wallet.address,
				amount: submitAmount,
				maxIterationsPerCollateral,
				feePct: simulation.feePct,
				collRedeemed: simulation.collRedeemed,
				slippageTolerance: REDEMPTION_SLIPPAGE_TOLERANCE
			};
			const flowDef = getRedeemBoldFlowDefinition(request);
			await txContext.startFlow(request, flowDef, {
				onSuccess: () => {
					redeemAmount = '';
					boldBalance.refresh();
				}
			});
		} catch (error) {
			console.error('Failed to start redeem flow:', error);
			submitError =
				error instanceof Error
					? error.message
					: 'Failed to start the redemption. Please try again.';
		} finally {
			isSubmitting = false;
		}
	}
</script>

<Screen title="Redeem BOLD" subtitle="Exchange BOLD for underlying collateral at $1 value">
	<div class="redeem-container">
		<!-- Shutdown branches are excluded from standard redemptions -->
		{#if shutdown.branchesInShutdown.length > 0}
			<Alert variant="warning" title="Branch Shutdown Detected">
				The {shutdown.branchNamesInShutdown}
				branch{shutdown.branchesInShutdown.length > 1 ? 'es are' : ' is'} shut down. Standard redemptions
				draw only from active branches. You can
				<a href={resolve('redeem/shutdown/')}
					>redeem from shutdown branches with a 2% bonus and a 0% fee</a
				>.
			</Alert>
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

		<!-- Large redemption warning -->
		{#if isLargeRedemption}
			<Alert variant="info" title="Large Redemption">
				For large redemptions, the amount may be capped at {maxIterationsPerCollateral} loans per collateral
				branch to limit gas costs. You can redeem the remainder in a follow-up transaction.
			</Alert>
		{/if}

		<!-- Truncation notice from the on-chain simulation -->
		{#if nothingRedeemable}
			<!-- CollateralRegistry redeems only from branches that aren't shut down
			     and whose TCR is at or above the shutdown threshold (SCR)
			     (TroveManager.getUnbackedPortionPriceAndRedeemability) -->
			<Alert variant="warning" title="Nothing to Redeem">
				No collateral can be redeemed right now. Redemptions only draw from branches that aren't
				shut down and whose total collateral ratio is above the shutdown threshold, and no branch
				meets that at the moment.
			</Alert>
		{:else if isTruncated}
			<Alert variant="info" title="Redemption Will Be Capped">
				Your redemption will be capped at
				<Amount value={truncatedBoldDisplay} decimals={2} /> BOLD — the most that can be redeemed right
				now. Raising the max iterations in advanced settings may increase this; any remainder can be redeemed
				in a follow-up transaction.
			</Alert>
		{/if}

		{#if simulationState === 'error'}
			<Alert variant="warning" title="Simulation Unavailable">
				The redemption preview could not be simulated. Redemptions are disabled until the preview is
				available, as it provides your slippage protection.
			</Alert>
		{/if}

		<!-- Advanced Settings -->
		<div class="advanced-section">
			<button
				type="button"
				class="advanced-toggle"
				onclick={() => (showAdvanced = !showAdvanced)}
				aria-expanded={showAdvanced}
				aria-controls="redeem-advanced-content"
			>
				<span>Advanced Settings</span>
				<span class="toggle-icon">{showAdvanced ? '▲' : '▼'}</span>
			</button>
			{#if showAdvanced}
				<div class="advanced-content" id="redeem-advanced-content">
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
								ariaLabel="Max iterations per collateral"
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

				{#if simulation === null}
					<span class="breakdown-label">
						{simulationState === 'loading' ? 'Simulating redemption…' : 'Preview unavailable'}
					</span>
				{:else}
					<div class="collateral-breakdown">
						<span class="breakdown-label">You will receive:</span>
						{#each collateralReceived as coll (coll.symbol)}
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
						{#if collateralReceived.some((coll) => coll.symbol === 'WETH')}
							<span class="breakdown-note">
								WETH is wrapped ether: an ERC-20 token worth the same as ETH.
							</span>
						{/if}
					</div>

					<div class="summary-row">
						<span class="summary-label">
							Redemption Fee ({feePercent === null ? '—' : feePercent.toFixed(2)}%)
						</span>
						<span class="summary-value">-<Amount value={feeBold} decimals={2} /> BOLD</span>
					</div>

					<div class="summary-row total">
						<span class="summary-label">Value Received</span>
						<span class="summary-value">$<Amount value={totalReceivedValue} decimals={2} /></span>
					</div>
				{/if}
			</div>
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
	</div>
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

	.breakdown-note {
		font-size: var(--text-xs);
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
