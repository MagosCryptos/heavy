<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Screen } from '#lib/components/layout/index.js';
	import { AmountInput } from '#lib/components/forms/index.js';
	import { Amount, TokenAmount } from '#lib/components/display/index.js';
	import { Button, Tabs, TokenIcon, Checkbox, Alert } from '#lib/components/ui/index.js';
	import { TxModal } from '#lib/components/transactions/index.js';
	import { wallet, positions, liquityStats } from '#lib/stores/index.js';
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
	import { wagmiConfig, getProtocolContract } from '#lib/web3/index.js';
	import { readContract } from '@wagmi/core';
	import { parseEther, formatEther } from 'viem';

	const pool = $derived(page.params.pool?.toUpperCase() ?? 'ETH');

	// Map pool symbol to branch ID
	const BRANCH_IDS: Record<string, BranchId> = { ETH: 0, WSTETH: 1, RETH: 2 };
	const branchId = $derived(BRANCH_IDS[pool] ?? 0);

	// An unknown pool param would silently render branch 0 (ETH) — funds routed
	// to the wrong/mislabeled pool. Bounce back to the pool list instead.
	$effect(() => {
		if (!(pool in BRANCH_IDS)) {
			goto(resolve('earn'), { replace: true });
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

	// User's BOLD balance backs the deposit Max button and its ceiling; bumped
	// after a deposit so Max never serves a stale balance.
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

	// parseEther throws on partial input (e.g. "1."); parse defensively.
	function parseAmount(value: string): bigint {
		try {
			return parseEther(value);
		} catch {
			return 0n;
		}
	}

	const tabs = [
		{ id: 'deposit', label: 'Deposit' },
		{ id: 'withdraw', label: 'Withdraw' },
		{ id: 'claim', label: 'Claim' },
		{ id: 'compound', label: 'Compound' }
	];

	// Get real position data if available
	const userPosition = $derived(positions.earnPositions.find((p) => p.symbol === pool));
	const poolData = $derived({
		apr: liquityStats.getSpApy(pool as CollateralSymbol) ?? 0,
		// Collateral gains are in the pool's collateral; yield gains are BOLD
		yourDeposit: userPosition ? Number(userPosition.deposit) / 1e18 : 0,
		earnedRewards: userPosition ? Number(userPosition.collGain) / 1e18 : 0,
		earnedYield: userPosition ? Number(userPosition.yieldGain) / 1e18 : 0
	});

	// Validation
	const isValidDeposit = $derived(
		wallet.isConnected &&
			parseFloat(depositAmount) > 0 &&
			boldBalance !== null &&
			parseAmount(depositAmount) <= boldBalance
	);
	// Compare against the exact on-chain deposit (bigint), not the lossy float
	// display value — a float Max can round above the true balance and revert.
	const isValidWithdraw = $derived(
		wallet.isConnected &&
			parseAmount(withdrawAmount) > 0n &&
			parseAmount(withdrawAmount) <= (userPosition?.deposit ?? 0n)
	);
	const hasRewards = $derived(poolData.earnedRewards > 0 || poolData.earnedYield > 0);

	// A full exit (withdraw == entire deposit) forces the reward claim, otherwise
	// the collateral gain is stashed and becomes unclaimable via withdrawFromSP.
	const withdrawWei = $derived(parseAmount(withdrawAmount));
	const isFullWithdraw = $derived(
		withdrawWei > 0n && withdrawWei === (userPosition?.deposit ?? 0n)
	);
	const effectiveClaimRewards = $derived(
		resolveClaimRewards(withdrawWei, userPosition?.deposit ?? 0n, claimRewardsChecked)
	);

	async function handleDeposit() {
		if (!wallet.address || !isValidDeposit) return;

		isSubmitting = true;
		startError = null;
		try {
			const request: EarnDepositRequest = {
				flowId: 'earnDeposit',
				account: wallet.address,
				branchId,
				amount: parseEther(depositAmount)
			};
			const flowDef = getEarnDepositFlowDefinition(request);
			await txContext.startFlow(request, flowDef);
			depositAmount = '';
			positions.fetchEarnPositions();
			balanceRefresh++;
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
				amount: parseEther(withdrawAmount),
				claimRewards: effectiveClaimRewards
			};
			const flowDef = getEarnWithdrawFlowDefinition(request);
			await txContext.startFlow(request, flowDef);
			withdrawAmount = '';
			claimRewardsChecked = true;
			positions.fetchEarnPositions();
		} catch (error) {
			console.error('Failed to start withdraw flow:', error);
			startError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}

	async function handleClaim() {
		if (!wallet.address || !hasRewards) return;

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
				await txContext.startFlow(request, getEarnClaimFlowDefinition(request));
			} else {
				// No recorded deposit: the rewards are stashed collateral from a
				// prior full exit; withdrawFromSP would revert _requireUserHasDeposit,
				// so recover via claimAllCollGains().
				const request: EarnClaimCollRequest = {
					flowId: 'earnClaimColl',
					account: wallet.address,
					branchId
				};
				await txContext.startFlow(request, getEarnClaimCollFlowDefinition(request));
			}
			positions.fetchEarnPositions();
		} catch (error) {
			console.error('Failed to start claim flow:', error);
			startError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}

	async function handleCompound() {
		if (!wallet.address || !hasRewards) return;

		isSubmitting = true;
		startError = null;
		try {
			const request: EarnCompoundRequest = {
				flowId: 'earnCompound',
				account: wallet.address,
				branchId
			};
			const flowDef = getEarnCompoundFlowDefinition(request);
			await txContext.startFlow(request, flowDef);
			positions.fetchEarnPositions();
		} catch (error) {
			console.error('Failed to start compound flow:', error);
			startError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}
</script>

<Screen title="{pool} Stability Pool" subtitle="Deposit BOLD to earn {pool} from liquidations">
	<div class="pool-container">
		{#if startError}
			<Alert variant="error" title="Transaction not started">{startError}</Alert>
		{/if}

		<div class="pool-stats">
			<div class="stat-card">
				<span class="stat-label">Your Deposit</span>
				<TokenAmount value={poolData.yourDeposit} symbol="BOLD" size="lg" />
			</div>
			<div class="stat-card">
				<span class="stat-label">Earned Rewards</span>
				<TokenAmount value={poolData.earnedRewards} symbol={pool} size="lg" />
			</div>
			<div class="stat-card">
				<span class="stat-label">Pool APR</span>
				<span class="apr"><Amount value={poolData.apr} decimals={1} suffix="%" size="lg" /></span>
			</div>
		</div>

		<div class="pool-actions">
			<Tabs {tabs} bind:active={activeTab} />

			{#if activeTab === 'deposit'}
				<div class="action-panel">
					<AmountInput
						bind:value={depositAmount}
						maxValue={boldBalance !== null ? formatEther(boldBalance) : ''}
						symbol="BOLD"
						label="Deposit Amount"
					/>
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
				<div class="action-panel">
					<AmountInput
						bind:value={withdrawAmount}
						symbol="BOLD"
						label="Withdraw Amount"
						maxValue={userPosition ? formatEther(userPosition.deposit) : ''}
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
				<div class="action-panel">
					<div class="claim-info">
						<span class="claim-label">Available to Claim</span>
						<TokenAmount value={poolData.earnedRewards} symbol={pool} size="lg" />
						{#if poolData.earnedYield > 0}
							<TokenAmount value={poolData.earnedYield} symbol="BOLD" size="lg" />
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
				<div class="action-panel">
					<div class="compound-info">
						<span class="claim-label">Available to Compound</span>
						<TokenAmount value={poolData.earnedRewards} symbol={pool} size="lg" />
						<p>
							Sell your {pool} rewards for BOLD and deposit back into the stability pool to increase your
							earning position.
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
							disabled={!hasRewards || isSubmitting}
						>
							{isSubmitting ? 'Processing...' : 'Compound Rewards'}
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
		color: var(--color-positive);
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
