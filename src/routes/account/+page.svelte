<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { getAddress, isAddress, isAddressEqual } from 'viem';
	import { Screen } from '#lib/components/layout/index.js';
	import { PositionCard, TokenAmount } from '#lib/components/display/index.js';
	import { Alert, Button, Input, LoadingSpinner, TokenIcon } from '#lib/components/ui/index.js';
	import { wallet, prices, liquityStats, governance } from '#lib/stores/index.js';
	import {
		txContext,
		getClaimCollateralSurplusFlowDefinition,
		getCollateralSurplus,
		describeFlowStartError,
		type ClaimCollateralSurplusRequest
	} from '#lib/transactions/index.js';
	import { BRANCHES, readTokenBalances } from '#lib/web3/index.js';
	import { isLiveTroveStatus, type FormattedTrove } from '#lib/graphql/index.js';
	import { readAccountTroves } from '#lib/troves/accountTroves.js';
	import { readEarnPositions } from '#lib/earn/positions.js';
	import { readGovernanceUserState, votingPowerShare } from '#lib/governance/userState.js';
	import { readStakingRewards } from '#lib/governance/stakingRewards.js';
	import { getSboldPosition, isSboldEnabled } from '#lib/sbold/index.js';
	import { buildLoanView } from '#lib/troves/loanView.js';
	import { getAllTroveExplorerLinks, getTroveNftExplorerUrl } from '#lib/web3/explorer.js';
	import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
	import type { Address, BranchId, CollateralSymbol } from '#lib/types/index.js';

	// ?address= (or upstream's ?a=) names the account to show; without it,
	// the connected wallet's. Everything here is read for that account
	// directly, not through the stores: they hold the connected account's
	// data, which the loan page acts on and a wallet switch clears.
	const addressParam = $derived(
		(page.url.searchParams.get('address') ?? page.url.searchParams.get('a'))?.trim() ?? null
	);
	const namedAccount = $derived(
		addressParam !== null && isAddress(addressParam) ? getAddress(addressParam) : null
	);
	const invalidAddress = $derived(addressParam !== null && namedAccount === null);
	const connected = $derived(wallet.isConnected && wallet.address ? wallet.address : null);
	// The wallet is read only when no account is named, so a wallet switch
	// leaves a named account's figures where they are
	const account = $derived<Address | null>(addressParam !== null ? namedAccount : connected);
	// Claiming and disconnecting are for the connected wallet's own account
	const isOwn = $derived(
		account !== null && connected !== null && isAddressEqual(account, connected)
	);

	const shortAddress = (address: string) => `${address.slice(0, 6)}...${address.slice(-4)}`;

	// Each section loads for the account shown, and clears when it changes
	function forAccount<T>(load: (account: Address) => Promise<T>, enabled = true) {
		const shown = account;
		return shown && enabled ? () => load(shown) : null;
	}

	const balances = new AsyncValue(() => forAccount(readTokenBalances), {
		label: 'load token balances'
	});
	const surplus = new AsyncValue(() => forAccount(readSurplus), {
		label: 'load claimable collateral'
	});
	const loans = new AsyncValue(() => forAccount(readAccountTroves), { label: 'load loans' });
	const deposits = new AsyncValue(() => forAccount(readEarnPositions), {
		label: 'load stability pool deposits'
	});
	const stake = new AsyncValue(() => forAccount((a) => readGovernanceUserState(a, [])), {
		label: 'load LQTY stake'
	});
	const rewards = new AsyncValue(() => forAccount(readStakingRewards), {
		label: 'load staking rewards'
	});
	const showSbold = isSboldEnabled();
	const sboldPosition = new AsyncValue(() => forAccount(getSboldPosition, showSbold), {
		label: 'load sBOLD deposit'
	});

	// Protocol-wide figures the cards show: pool APRs and all staked voting
	// power, which a stake's share is of
	onMount(() => {
		liquityStats.fetchStats();
		if (!governance.totalStake) governance.fetchTotalStake();
	});

	// Collateral left over from liquidations, per branch
	async function readSurplus(shown: Address) {
		const amounts = await Promise.all(BRANCHES.map((b) => getCollateralSurplus(b.id, shown)));
		return BRANCHES.map((b, i) => ({
			branchId: b.id,
			symbol: b.symbol,
			amount: amounts[i]!
		})).filter((s) => s.amount > 0n);
	}

	const surplusList = $derived(surplus.current ?? []);
	let isSubmitting = $state(false);
	// startFlow rejects before the tx modal exists when step building fails,
	// so a preparation failure has nowhere else to be shown. Kept with the
	// account it was for, so it goes when another is shown.
	let claimStartFailure = $state<{ account: Address; message: string } | null>(null);
	const claimStartError = $derived(
		claimStartFailure && account && isAddressEqual(claimStartFailure.account, account)
			? claimStartFailure.message
			: null
	);

	async function handleClaimSurplus(branchId: BranchId) {
		if (!isOwn || !connected) return;
		isSubmitting = true;
		claimStartFailure = null;
		try {
			const request: ClaimCollateralSurplusRequest = {
				flowId: 'claimCollateralSurplus',
				account: connected,
				branchId
			};
			await txContext.startFlow(request, getClaimCollateralSurplusFlowDefinition(request), {
				onSuccess: () => surplus.refresh()
			});
		} catch (error) {
			console.error('Failed to claim surplus:', error);
			claimStartFailure = { account: connected, message: describeFlowStartError(error) };
		} finally {
			isSubmitting = false;
		}
	}

	// Positions. A loan of the connected account's opens its loan page; any
	// other account's links to its NFT on the block explorer, since the loan
	// page acts for the connected wallet.
	const troveList = $derived(loans.current?.troves ?? []);
	const liquidatedLoans = $derived(troveList.filter((t) => t.status === 'liquidated'));

	function loanHref(trove: FormattedTrove) {
		return isOwn
			? resolve('loan/colldebt/') + `?coll=${trove.collateralIndex}&trove=${trove.troveId}`
			: getTroveNftExplorerUrl(trove.collateralIndex as BranchId, trove.troveId);
	}

	const loanCards = $derived(
		troveList
			.filter((t) => isLiveTroveStatus(t.status))
			.map((t) => {
				const view = buildLoanView(t, prices.getPrice(t.collateralSymbol as CollateralSymbol));
				return {
					key: `${t.collateralIndex}:${t.troveId}`,
					type: 'borrow' as const,
					collateralSymbol: t.collateralSymbol,
					collateralAmount: view.collateralAmount,
					debtAmount: view.debtAmount,
					interestRate: view.interestRate,
					ltv: view.ltv,
					riskLevel: view.riskLevel,
					tag: t.isZombie ? 'Redeemed below minimum' : t.status === 'redeemed' ? 'Redeemed' : null,
					href: loanHref(t),
					external: !isOwn
				};
			})
	);

	// A deposit liquidations used up can still hold gains to claim
	const earnCards = $derived(
		(deposits.current ?? [])
			.filter((p) => p.deposit > 0n || p.collGain > 0n || p.yieldGain > 0n)
			.map((p) => ({
				type: 'earn' as const,
				collateralSymbol: p.symbol,
				depositAmount: Number(p.deposit) / 1e18,
				earnedAmount: Number(p.collGain) / 1e18,
				apr: liquityStats.getSpApy(p.symbol),
				href: isOwn ? resolve('/earn/[pool]', { pool: p.symbol.toLowerCase() }) : undefined
			}))
	);

	const stakeCard = $derived.by(() => {
		const state = stake.current;
		if (!state || state.stakedLQTY === 0n) return null;
		const share = governance.totalStake
			? votingPowerShare(state, governance.totalStake, BigInt(governance.nowSec))
			: null;
		return {
			type: 'stake' as const,
			staked: state.stakedLQTY,
			votingPowerShare: share === null ? null : share * 100,
			rewards: rewards.current,
			href: isOwn ? resolve('stake/') : undefined
		};
	});

	const sboldCard = $derived.by(() => {
		const position = sboldPosition.current;
		if (!position || position.sboldBalance === 0n) return null;
		return {
			type: 'sbold' as const,
			boldValue: position.boldValue,
			shares: position.sboldBalance,
			href: isOwn ? resolve('earn/sbold/') : undefined
		};
	});

	// Rewards too: the stake card would show them as unknown until they land
	const positionsLoading = $derived(
		loans.loading || deposits.loading || stake.loading || rewards.loading || sboldPosition.loading
	);
	const hasPositions = $derived(
		loanCards.length > 0 || earnCards.length > 0 || stakeCard !== null || sboldCard !== null
	);

	// What couldn't be loaded. A failed read isn't "no positions", and the
	// cards that did load may be only some of them.
	const positionsError = $derived(
		[
			loans.failed && 'loans',
			deposits.failed && 'stability pool deposits',
			stake.failed && 'LQTY stake',
			sboldPosition.failed && 'sBOLD deposit'
		]
			.filter(Boolean)
			.join(', ')
	);

	function retryPositions() {
		for (const value of [loans, deposits, stake, sboldPosition]) {
			if (value.failed) value.refresh();
		}
	}

	const unlistedCount = $derived(loans.current?.unlistedCount ?? 0);
	const unindexedCount = $derived(loans.current?.unindexedCount ?? 0);

	// Another account, by its address
	let addressInput = $state('');
	let addressInputError = $state('');

	function viewAccount(e: Event) {
		e.preventDefault();
		const text = addressInput.trim();
		if (!isAddress(text)) {
			addressInputError = 'Enter an account address: 0x and 40 hex digits.';
			return;
		}
		addressInputError = '';
		addressInput = '';
		goto(resolve('account/') + `?address=${getAddress(text)}`);
	}
</script>

<Screen title="Account" subtitle="Balances and positions">
	<div class="account-container">
		<!-- Wallet Info -->
		<div class="wallet-card">
			<div class="wallet-header">
				<span class="wallet-label"
					>{addressParam === null || isOwn ? 'Connected Wallet' : 'Account'}</span
				>
				{#if isOwn}
					<Button variant="tertiary" size="sm" onclick={() => wallet.disconnectWallet()}>
						Disconnect
					</Button>
				{/if}
			</div>
			{#if invalidAddress}
				<Alert variant="error" title="Not an account address">
					The link's address isn't a valid Ethereum address.
				</Alert>
			{:else if account}
				<div class="wallet-address" title={account}>{shortAddress(account)}</div>
				<div class="trove-explorer-links">
					<span class="explorer-hint">{isOwn ? 'Find your loans on:' : 'Find its loans on:'}</span>
					{#each getAllTroveExplorerLinks(account) as link (link.url)}
						<a href={link.url} target="_blank" rel="noopener noreferrer">{link.name} ↗</a>
					{/each}
				</div>
			{:else}
				<Button variant="primary" onclick={() => wallet.connect()}>Connect Wallet</Button>
			{/if}
			{#if addressParam !== null && !isOwn && connected}
				<a class="own-account-link" href={resolve('account/')}>Back to your account</a>
			{/if}
		</div>

		{#if account}
			<!-- Collateral Surplus Section -->
			{#if surplusList.length > 0 || surplus.loading || surplus.failed}
				<div class="surplus-section">
					<h2 class="section-title">Claimable Collateral</h2>
					{#if surplus.failed}
						<Alert variant="error" title="Couldn't load claimable collateral">
							<Button variant="secondary" size="sm" onclick={() => surplus.refresh()}>Retry</Button>
						</Alert>
					{:else if isOwn}
						<Alert variant="info" title="Liquidation Surplus">
							You have collateral remaining from liquidated positions that can be claimed.
						</Alert>
					{:else}
						<Alert variant="info" title="Liquidation Surplus">
							This account has collateral remaining from liquidated positions. Only its owner can
							claim it.
						</Alert>
					{/if}
					{#if claimStartError}
						<Alert variant="error" title="Transaction not started">{claimStartError}</Alert>
					{/if}
					{#if surplus.loading}
						<div class="loading">Loading surplus balances...</div>
					{:else if surplusList.length > 0}
						<div class="surplus-list">
							{#each surplusList as item (item.branchId)}
								<div class="surplus-item">
									<div class="token-info">
										<TokenIcon symbol={item.symbol} size="md" />
										<div class="token-names">
											<span class="token-name">{item.symbol}</span>
											<span class="token-symbol">Surplus</span>
										</div>
									</div>
									<div class="surplus-actions">
										<TokenAmount value={item.amount} symbol={item.symbol} showIcon={false} />
										{#if isOwn}
											<Button
												variant="primary"
												size="sm"
												onclick={() => handleClaimSurplus(item.branchId)}
												disabled={isSubmitting}
											>
												{isSubmitting ? 'Claiming...' : 'Claim'}
											</Button>
										{/if}
									</div>
								</div>
							{/each}
						</div>
					{/if}
				</div>
			{/if}

			<!-- Positions -->
			<div class="positions-section">
				<h2 class="section-title">Positions</h2>
				{#if positionsLoading}
					<div class="loading">
						<LoadingSpinner label="Loading positions..." />
					</div>
				{:else}
					{#if positionsError}
						<div class="positions-error">
							<Alert variant="error" title="Couldn't load every position">
								The {positionsError} couldn't be loaded, so this list may be incomplete.
							</Alert>
							<Button variant="secondary" size="sm" onclick={retryPositions}>Retry</Button>
						</div>
					{/if}
					{#if loans.current?.source === 'chain'}
						<Alert variant="warning" title="Loans listed from the chain">
							The subgraph isn't answering, so the loans were looked up on the chain.
							{#if unlistedCount > 0}
								{unlistedCount === 1
									? "One of them couldn't be listed."
									: `${unlistedCount} of them couldn't be listed.`}
							{/if}
						</Alert>
					{/if}
					{#if loans.current?.source !== 'chain' && (unindexedCount > 0 || unlistedCount > 0)}
						<Alert variant="info" title="The subgraph is behind the chain">
							{#if unindexedCount > 0}
								{unindexedCount === 1 ? 'One loan isn’t' : `${unindexedCount} loans aren’t`} in it yet,
								so {unindexedCount === 1 ? 'it was' : 'they were'} read from the chain.
							{/if}
							{#if unlistedCount > 0}
								{unlistedCount === 1 ? 'One more' : `${unlistedCount} more`} couldn’t be listed.
							{/if}
						</Alert>
					{/if}
					{#if hasPositions}
						<div class="positions-list">
							{#each loanCards as { key, ...card } (key)}
								<PositionCard {...card} />
							{/each}
							{#each earnCards as card (card.collateralSymbol)}
								<PositionCard {...card} />
							{/each}
							{#if stakeCard}
								<PositionCard {...stakeCard} />
							{/if}
							{#if sboldCard}
								<PositionCard {...sboldCard} />
							{/if}
						</div>
					{:else if !positionsError && unlistedCount === 0}
						<p class="empty">
							{isOwn ? "You don't have any open positions." : 'This account has no open positions.'}
						</p>
					{/if}
					{#if liquidatedLoans.length > 0}
						<details class="liquidated">
							<summary>Liquidated loans ({liquidatedLoans.length})</summary>
							<ul>
								{#each liquidatedLoans as trove (trove.id)}
									<li>
										<TokenIcon symbol={trove.collateralSymbol} size="sm" />
										<span>{trove.collateralSymbol} loan {shortAddress(trove.troveId)}</span>
										<a
											href={loanHref(trove)}
											target={isOwn ? undefined : '_blank'}
											rel={isOwn ? undefined : 'noopener noreferrer'}
										>
											{isOwn ? 'View' : 'Explorer ↗'}
										</a>
									</li>
								{/each}
							</ul>
						</details>
					{/if}
				{/if}
			</div>

			<!-- Balances -->
			<div class="balances-section">
				<h2 class="section-title">Token Balances</h2>
				{#if balances.loading}
					<p class="balances-empty">Loading balances…</p>
				{:else if balances.failed}
					<Alert variant="error" title="Couldn't load balances">
						<Button variant="secondary" size="sm" onclick={() => balances.refresh()}>Retry</Button>
					</Alert>
				{/if}
				<div class="balances-list">
					{#each balances.current ?? [] as token (token.symbol)}
						<div class="balance-item">
							<div class="token-info">
								<TokenIcon symbol={token.symbol} size="md" />
								<div class="token-names">
									<span class="token-name">{token.name}</span>
									<span class="token-symbol">{token.symbol}</span>
								</div>
							</div>
							{#if token.balance === null}
								<span class="balance-unknown">—</span>
							{:else}
								<TokenAmount value={token.balance} symbol={token.symbol} showIcon={false} />
							{/if}
						</div>
					{/each}
				</div>
			</div>
		{:else if !invalidAddress}
			<p class="balances-empty">Connect your wallet to view your balances and positions.</p>
		{/if}

		<!-- Any account, by its address -->
		<form class="view-account" onsubmit={viewAccount}>
			<Input
				label="View another account"
				placeholder="0x…"
				bind:value={addressInput}
				error={addressInputError}
			/>
			<Button type="submit" variant="secondary" disabled={!addressInput.trim()}>View</Button>
		</form>
	</div>
</Screen>

<style>
	.account-container {
		display: flex;
		flex-direction: column;
		gap: var(--space-32);
		max-width: 560px;
	}

	.wallet-card {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
		padding: var(--space-24);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.wallet-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}

	.wallet-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.wallet-address {
		font-family: var(--font-mono);
		font-size: var(--text-lg);
		font-weight: var(--weight-medium);
	}

	.trove-explorer-links {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-8) var(--space-12);
		margin-top: var(--space-8);
		font-size: var(--text-sm);
	}

	.explorer-hint {
		color: var(--color-content-alt);
	}

	.trove-explorer-links a {
		color: var(--color-primary);
		text-decoration: none;
	}

	.trove-explorer-links a:hover {
		text-decoration: underline;
	}

	.balances-section,
	.surplus-section,
	.positions-section {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
	}

	.surplus-list {
		display: flex;
		flex-direction: column;
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		overflow: hidden;
	}

	.surplus-item {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: var(--space-16);
		border-bottom: 1px solid var(--color-border);
	}

	.surplus-item:last-child {
		border-bottom: none;
	}

	.surplus-actions {
		display: flex;
		align-items: center;
		gap: var(--space-16);
	}

	.positions-list {
		display: grid;
		gap: var(--space-16);
	}

	.positions-error {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-8);
	}

	.empty {
		margin: 0;
		color: var(--color-content-alt);
	}

	.liquidated summary {
		cursor: pointer;
		color: var(--color-content-alt);
		font-size: var(--text-sm);
	}

	.liquidated ul {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
		margin: var(--space-12) 0 0;
		padding: 0;
		list-style: none;
	}

	.liquidated li {
		display: flex;
		align-items: center;
		gap: var(--space-8);
		font-size: var(--text-sm);
	}

	.liquidated li a {
		margin-left: auto;
		color: var(--color-primary);
		text-decoration: none;
	}

	.own-account-link {
		font-size: var(--text-sm);
		color: var(--color-primary);
		text-decoration: none;
	}

	.view-account {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-8);
	}

	.loading {
		padding: var(--space-16);
		color: var(--color-content-alt);
		text-align: center;
	}

	.section-title {
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
		margin: 0;
	}

	.balances-list {
		display: flex;
		flex-direction: column;
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		overflow: hidden;
	}

	.balance-item {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: var(--space-16);
		border-bottom: 1px solid var(--color-border);
	}

	.balance-item:last-child {
		border-bottom: none;
	}

	.token-info {
		display: flex;
		align-items: center;
		gap: var(--space-12);
	}

	.token-names {
		display: flex;
		flex-direction: column;
	}

	.token-name {
		font-weight: var(--weight-medium);
	}

	.token-symbol {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.balances-empty {
		color: var(--color-content-alt);
		margin: 0;
	}

	.balance-unknown {
		color: var(--color-content-alt);
	}
</style>
