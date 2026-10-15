<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Screen } from '#lib/components/layout/index.js';
	import { AmountInput } from '#lib/components/forms/index.js';
	import { Amount, TokenAmount, UpdateBox, ValueUpdate } from '#lib/components/display/index.js';
	import { EarnPositionsError } from '#lib/components/earn/index.js';
	import { Button, Tabs, TokenIcon, Checkbox, Alert } from '#lib/components/ui/index.js';
	import { wallet, positions, liquityStats, pools } from '#lib/stores/index.js';
	import {
		txContext,
		describeFlowStartError,
		getEarnDepositFlowDefinition,
		getEarnWithdrawFlowDefinition,
		getEarnClaimFlowDefinition,
		getEarnClaimCollFlowDefinition,
		getEarnCompoundFlowDefinition,
		resolveClaimRewards,
		type EarnDepositRequest,
		type EarnWithdrawRequest,
		type EarnClaimRequest,
		type EarnClaimCollRequest,
		type EarnCompoundRequest
	} from '#lib/transactions/index.js';
	import type { BranchId, CollateralSymbol } from '#lib/types/index.js';
	import { readBoldBalance } from '#lib/web3/index.js';
	import { findBranch } from '#lib/web3/env.js';
	import {
		exceedsBalance,
		insufficientBalanceMessage,
		exceedsPositionMessage
	} from '#lib/validation/balance.js';
	import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
	import { previewSpChange, poolShare } from '#lib/utils/stabilityPool.js';
	import { formatEther } from 'viem';
	import { parseDecimal, isInvalidNumber, INVALID_NUMBER_MESSAGE } from '#lib/utils/decimal.js';

	const pool = $derived(page.params.pool?.toUpperCase() ?? 'ETH');

	const branchId = $derived(findBranch(pool)?.id ?? 0);

	// An unknown pool param would silently render branch 0 (ETH) — funds routed
	// to the wrong/mislabeled pool. Bounce back to the pool list instead.
	$effect(() => {
		if (!findBranch(pool)) {
			goto(resolve('earn/'), { replace: true });
		}
	});

	// Pool stats don't depend on the wallet — fetch once on mount so a wallet
	// change doesn't needlessly refetch them.
	onMount(() => {
		liquityStats.fetchStats();
	});

	// The user's stability-pool positions do depend on the wallet.
	$effect(() => {
		if (wallet.isConnected && wallet.address) {
			positions.fetchEarnPositions();
		}
	});

	let activeTab = $state('deposit');
	let depositAmount = $state('');
	let withdrawAmount = $state('');
	let isSubmitting = $state(false);
	// Building a flow reads on-chain preconditions (the BOLD allowance for a
	// deposit), and startFlow rejects before the tx modal exists — so a failure
	// here has nowhere else to be shown.
	let startError = $state<string | null>(null);
	// "Also claim rewards" on withdraw (default on). Forced on for a full exit so
	// the collateral gain isn't stranded in stashedColl.
	let claimRewardsChecked = $state(true);

	// User's BOLD balance backs the deposit Max button and its ceiling;
	// refreshed after a deposit so Max never serves a stale balance.
	const boldBalance = new AsyncValue(
		() => {
			const account = wallet.address;
			return account ? () => readBoldBalance(account) : null;
		},
		{ label: 'fetch BOLD balance' }
	);

	// What the user typed, parsed exactly; null when it isn't a number
	const depositWei = $derived(parseDecimal(depositAmount));
	const withdrawWei = $derived(parseDecimal(withdrawAmount) ?? 0n);

	const tabs = [
		{ id: 'deposit', label: 'Deposit' },
		{ id: 'withdraw', label: 'Withdraw' },
		{ id: 'claim', label: 'Claim' },
		{ id: 'compound', label: 'Compound' }
	];

	// Get real position data if available
	const userPosition = $derived(positions.earnPositions.find((p) => p.symbol === pool));
	const poolData = $derived({
		// null when the stats API has no figure; shown as "—", not 0%
		apr: liquityStats.getSpApy(pool as CollateralSymbol),
		// Collateral gains are in the pool's collateral; yield gains are BOLD
		yourDeposit: userPosition ? Number(userPosition.deposit) / 1e18 : 0,
		earnedRewards: userPosition ? Number(userPosition.collGain) / 1e18 : 0,
		earnedYield: userPosition ? Number(userPosition.yieldGain) / 1e18 : 0
	});

	// Validation
	const isValidDeposit = $derived(
		wallet.isConnected &&
			depositWei !== null &&
			depositWei > 0n &&
			boldBalance.current !== null &&
			depositWei <= boldBalance.current
	);
	// Compare against the exact on-chain deposit (bigint), not the lossy float
	// display value — a float Max can round above the true balance and revert.
	const isValidWithdraw = $derived(
		wallet.isConnected && withdrawWei > 0n && withdrawWei <= (userPosition?.deposit ?? 0n)
	);
	const hasRewards = $derived(poolData.earnedRewards > 0 || poolData.earnedYield > 0);
	// Compounding folds the BOLD yield into the deposit; collateral gains are
	// stashed, not sold, so only yield makes the action do anything
	const hasYield = $derived(poolData.earnedYield > 0);

	// A full exit (withdraw == entire deposit) forces the reward claim, otherwise
	// the collateral gain is stashed and becomes unclaimable via withdrawFromSP.
	const isFullWithdraw = $derived(
		withdrawWei > 0n && withdrawWei === (userPosition?.deposit ?? 0n)
	);
	const effectiveClaimRewards = $derived(
		resolveClaimRewards(withdrawWei, userPosition?.deposit ?? 0n, claimRewardsChecked)
	);

	// The deposit and pool share before and after the change on screen. The
	// deposit folds the unpaid BOLD yield in, and so does a withdrawal that
	// doesn't claim (utils/stabilityPool.ts).
	const poolTotal = $derived(pools.getPool(pool as CollateralSymbol)?.totalDeposits ?? null);
	const preview = $derived.by(() => {
		if (!userPosition || poolTotal === null) return null;
		const after =
			activeTab === 'deposit'
				? previewSpChange(userPosition, poolTotal, { kind: 'deposit', amount: depositWei ?? 0n })
				: previewSpChange(userPosition, poolTotal, {
						kind: 'withdraw',
						amount: withdrawWei,
						claim: effectiveClaimRewards
					});
		return {
			share: poolShare(userPosition.deposit, poolTotal),
			newDeposit: after.deposit,
			newShare: poolShare(after.deposit, after.poolTotal)
		};
	});

	async function handleDeposit() {
		if (!wallet.address || !isValidDeposit || depositWei === null) return;

		isSubmitting = true;
		startError = null;
		try {
			const request: EarnDepositRequest = {
				flowId: 'earnDeposit',
				account: wallet.address,
				branchId,
				amount: depositWei
			};
			const flowDef = getEarnDepositFlowDefinition(request);
			await txContext.startFlow(request, flowDef, {
				onSuccess: () => {
					depositAmount = '';
					positions.fetchEarnPositions();
					boldBalance.refresh();
				}
			});
		} catch (error) {
			console.error('Failed to start deposit flow:', error);
			startError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}

	async function handleWithdraw() {
		if (!wallet.address || !isValidWithdraw) return;

		isSubmitting = true;
		startError = null;
		try {
			const request: EarnWithdrawRequest = {
				flowId: 'earnWithdraw',
				account: wallet.address,
				branchId,
				amount: withdrawWei,
				claimRewards: effectiveClaimRewards
			};
			const flowDef = getEarnWithdrawFlowDefinition(request);
			await txContext.startFlow(request, flowDef, {
				onSuccess: () => {
					withdrawAmount = '';
					claimRewardsChecked = true;
					positions.fetchEarnPositions();
					boldBalance.refresh();
				}
			});
		} catch (error) {
			console.error('Failed to start withdraw flow:', error);
			startError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}

	async function handleClaim() {
		if (!wallet.address || !hasRewards) return;
		// A claim pays the BOLD yield into the wallet, which the deposit
		// tab's balance and Max show
		const onSuccess = () => {
			positions.fetchEarnPositions();
			boldBalance.refresh();
		};

		isSubmitting = true;
		startError = null;
		try {
			// Which entrypoint works is decided by the RECORDED deposit
			// (deposits[user].initialValue), not the compounded one:
			// withdrawFromSP requires initialValue > 0 and claimAllCollGains
			// requires initialValue == 0. Liquidations compound a deposit down and
			// it can round to zero while initialValue is still positive, so
			// branching on the compounded figure picks claimAllCollGains for a
			// depositor the contract still considers active — and it reverts.
			if ((userPosition?.initialDeposit ?? 0n) > 0n) {
				// Still a recorded depositor: withdrawFromSP(0, true) claims coll
				// + yield gains.
				const request: EarnClaimRequest = {
					flowId: 'earnClaim',
					account: wallet.address,
					branchId
				};
				await txContext.startFlow(request, getEarnClaimFlowDefinition(request), { onSuccess });
			} else {
				// No recorded deposit: the rewards are stashed collateral from a
				// prior full exit; withdrawFromSP would revert _requireUserHasDeposit,
				// so recover via claimAllCollGains().
				const request: EarnClaimCollRequest = {
					flowId: 'earnClaimColl',
					account: wallet.address,
					branchId
				};
				await txContext.startFlow(request, getEarnClaimCollFlowDefinition(request), {
					onSuccess
				});
			}
		} catch (error) {
			console.error('Failed to start claim flow:', error);
			startError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}

	async function handleCompound() {
		if (!wallet.address || !hasYield) return;

		isSubmitting = true;
		startError = null;
		try {
			const request: EarnCompoundRequest = {
				flowId: 'earnCompound',
				account: wallet.address,
				branchId
			};
			const flowDef = getEarnCompoundFlowDefinition(request);
			await txContext.startFlow(request, flowDef, {
				onSuccess: () => positions.fetchEarnPositions()
			});
		} catch (error) {
			console.error('Failed to start compound flow:', error);
			startError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}
</script>

{#snippet positionUpdate()}
	<UpdateBox>
		<ValueUpdate label="Your Deposit">
			{#snippet before()}
				<Amount value={userPosition?.deposit ?? null} decimals={2} suffix=" BOLD" />
			{/snippet}
			{#snippet after()}
				<Amount value={preview?.newDeposit ?? null} decimals={2} suffix=" BOLD" />
			{/snippet}
		</ValueUpdate>
		<ValueUpdate label="Pool Share">
			{#snippet before()}
				<Amount value={preview?.share ?? null} units={16} decimals={2} suffix="%" />
			{/snippet}
			{#snippet after()}
				<Amount value={preview?.newShare ?? null} units={16} decimals={2} suffix="%" />
			{/snippet}
		</ValueUpdate>
	</UpdateBox>
{/snippet}

<Screen title="{pool} Stability Pool" subtitle="Deposit BOLD to earn {pool} from liquidations">
	<div class="pool-container">
		{#if startError}
			<Alert variant="error" title="Transaction not started">{startError}</Alert>
		{/if}
		<EarnPositionsError />

		<div class="pool-stats">
			<div class="stat-card">
				<span class="stat-label">Your Deposit</span>
				<!-- No position means not loaded or not readable, which isn't a zero -->
				{#if userPosition}
					<TokenAmount value={poolData.yourDeposit} symbol="BOLD" size="lg" />
				{:else}
					<span class="unknown">—</span>
				{/if}
			</div>
			<div class="stat-card">
				<span class="stat-label">Earned Rewards</span>
				{#if userPosition}
					<TokenAmount value={poolData.earnedRewards} symbol={pool} size="lg" />
				{:else}
					<span class="unknown">—</span>
				{/if}
			</div>
			<div class="stat-card">
				<span class="stat-label">Pool APR</span>
				<span class="apr">
					{#if poolData.apr === null}
						—
					{:else}
						<Amount value={poolData.apr} decimals={1} suffix="%" size="lg" />
					{/if}
				</span>
			</div>
		</div>

		<div class="pool-actions">
			<Tabs {tabs} bind:active={activeTab} panelId="pool-panel" />

			{#if activeTab === 'deposit'}
				<div
					class="action-panel"
					id="pool-panel"
					role="tabpanel"
					aria-labelledby="pool-panel-tab-{activeTab}"
				>
					<AmountInput
						bind:value={depositAmount}
						maxValue={boldBalance.current !== null ? formatEther(boldBalance.current) : ''}
						symbol="BOLD"
						label="Deposit Amount"
						error={isInvalidNumber(depositAmount)
							? INVALID_NUMBER_MESSAGE
							: exceedsBalance(depositWei, boldBalance.current)
								? insufficientBalanceMessage('BOLD')
								: ''}
					/>
					{#if userPosition}
						{@render positionUpdate()}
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
			{:else if activeTab === 'withdraw'}
				<div
					class="action-panel"
					id="pool-panel"
					role="tabpanel"
					aria-labelledby="pool-panel-tab-{activeTab}"
				>
					<AmountInput
						bind:value={withdrawAmount}
						symbol="BOLD"
						label="Withdraw Amount"
						maxValue={userPosition ? formatEther(userPosition.deposit) : ''}
						error={isInvalidNumber(withdrawAmount)
							? INVALID_NUMBER_MESSAGE
							: exceedsBalance(withdrawWei, userPosition?.deposit ?? null)
								? exceedsPositionMessage('deposit')
								: ''}
					/>
					{#if userPosition && userPosition.deposit > 0n}
						<Checkbox
							checked={effectiveClaimRewards}
							disabled={isFullWithdraw}
							label={isFullWithdraw
								? `Claim ${pool} rewards (required on full withdrawal)`
								: `Also claim ${pool} rewards`}
							onchange={(c) => (claimRewardsChecked = c)}
						/>
					{/if}
					{#if userPosition}
						{@render positionUpdate()}
					{/if}
					{#if !wallet.isConnected}
						<Button variant="primary" size="lg" onclick={() => wallet.connect()}>
							Connect Wallet
						</Button>
					{:else}
						<Button
							variant="primary"
							size="lg"
							onclick={handleWithdraw}
							disabled={!isValidWithdraw || isSubmitting}
						>
							{isSubmitting ? 'Processing...' : 'Withdraw BOLD'}
						</Button>
					{/if}
				</div>
			{:else if activeTab === 'claim'}
				<div
					class="action-panel"
					id="pool-panel"
					role="tabpanel"
					aria-labelledby="pool-panel-tab-{activeTab}"
				>
					<div class="claim-info">
						<span class="claim-label">Available to Claim</span>
						<!-- No position means not loaded or not readable, which isn't a zero -->
						{#if userPosition}
							<TokenAmount value={poolData.earnedRewards} symbol={pool} size="lg" />
							{#if poolData.earnedYield > 0}
								<TokenAmount value={poolData.earnedYield} symbol="BOLD" size="lg" />
							{/if}
						{:else}
							<span class="unknown">—</span>
						{/if}
					</div>
					{#if !wallet.isConnected}
						<Button variant="primary" size="lg" onclick={() => wallet.connect()}>
							Connect Wallet
						</Button>
					{:else}
						<Button
							variant="primary"
							size="lg"
							onclick={handleClaim}
							disabled={!hasRewards || isSubmitting}
						>
							{isSubmitting ? 'Processing...' : 'Claim Rewards'}
						</Button>
					{/if}
				</div>
			{:else if activeTab === 'compound'}
				<div
					class="action-panel"
					id="pool-panel"
					role="tabpanel"
					aria-labelledby="pool-panel-tab-{activeTab}"
				>
					<div class="compound-info">
						<span class="claim-label">Available to Compound</span>
						{#if userPosition}
							<TokenAmount value={poolData.earnedYield} symbol="BOLD" size="lg" />
						{:else}
							<span class="unknown">—</span>
						{/if}
						<p>
							Add your BOLD yield to your deposit so it earns too. Your {pool} gains stay in the pool
							and can be claimed at any time.
						</p>
					</div>
					{#if !wallet.isConnected}
						<Button variant="primary" size="lg" onclick={() => wallet.connect()}>
							Connect Wallet
						</Button>
					{:else}
						<Button
							variant="primary"
							size="lg"
							onclick={handleCompound}
							disabled={!hasYield || isSubmitting}
						>
							{isSubmitting ? 'Processing...' : 'Compound Rewards'}
						</Button>
					{/if}
				</div>
			{/if}
		</div>
	</div>
</Screen>

<style>
	.pool-container {
		display: flex;
		flex-direction: column;
		gap: var(--space-32);
		max-width: 480px;
	}

	.pool-stats {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: var(--space-16);
	}

	/* Three cards of a token amount don't fit side by side on a phone */
	@media (max-width: 640px) {
		.pool-stats {
			grid-template-columns: 1fr;
		}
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

	.apr {
		font-size: var(--text-xl);
		font-weight: var(--weight-bold);
		color: var(--color-positive-text);
	}

	.unknown {
		font-size: var(--text-xl);
		color: var(--color-content-alt);
	}

	.pool-actions {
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

	.claim-info,
	.compound-info {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
	}

	.claim-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.compound-info p {
		color: var(--color-content-alt);
		margin: 0;
	}
</style>
