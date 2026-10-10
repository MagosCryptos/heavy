<script lang="ts" module>
	import { setContext, getContext } from 'svelte';
	import type { FormattedTrove } from '#lib/graphql/index.js';
	import type { LoanView } from '#lib/utils/loanView.js';

	const LOAN_CONTEXT_KEY = 'loan';

	export function getLoanContext(): { trove: FormattedTrove | null; loan: LoanView } {
		return getContext(LOAN_CONTEXT_KEY);
	}
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Screen } from '#lib/components/layout/index.js';
	import { Tabs, TokenIcon, Alert, Button, LoadingSpinner } from '#lib/components/ui/index.js';
	import { Amount, RiskBadge, TokenAmount } from '#lib/components/display/index.js';
	import { troves, prices, shutdown, protocolStats, wallet } from '#lib/stores/index.js';
	import { buildLoanView } from '#lib/utils/loanView.js';
	import { isLiveTroveStatus } from '#lib/graphql/index.js';
	import { getRedemptionRisk } from '#lib/utils/risk.js';
	import type { BranchId, CollateralSymbol } from '#lib/types/index.js';
	import type { Snippet } from 'svelte';

	let { children }: { children: Snippet } = $props();

	// Interest-rate brackets feed the redemption-risk badge below; the loan
	// page can be entered directly, so fetch once if the dashboard hasn't.
	onMount(() => {
		if (!protocolStats.lastUpdated) protocolStats.fetchStats();
	});

	// The loan page can be entered directly (deep link / reload), so the trove
	// store may be empty — the dashboard is the only other place that fills it.
	// Fetch for the connected account so real positions load instead of falling
	// through to the placeholder below.
	$effect(() => {
		if (wallet.address) troves.fetchTroves(wallet.address);
	});

	function retryTroves() {
		if (wallet.address) troves.fetchTroves(wallet.address);
	}

	// Trove lookup params: dashboard links use ?coll=<index>&trove=<troveId>,
	// older links use ?id=<composite subgraph id>
	const collParam = $derived(page.url.searchParams.get('coll'));
	const troveParam = $derived(page.url.searchParams.get('trove'));
	const troveId = $derived(page.url.searchParams.get('id'));

	// Get current tab from URL. Paths end in a slash (trailingSlash in the root
	// +layout.ts), so the tab is the last non-empty segment
	const currentTab = $derived(page.url.pathname.split('/').filter(Boolean).pop() || 'colldebt');

	// Get actual trove data from store (by coll+trove params, by ID, or first)
	const userTrove = $derived.by(() => {
		if (collParam !== null && troveParam !== null) {
			return troves.getTrove(Number(collParam), troveParam) ?? null;
		}
		if (troveId) {
			return troves.troves.find((t) => t.id === troveId) ?? null;
		}
		// No loan named: the first open one. The list is sorted by last update,
		// so its first entry is often a loan that was just closed.
		return troves.activeTroves[0] ?? null;
	});

	// A link can name a loan that has since been closed or liquidated, and
	// the close tab lands here once its transaction confirms
	const closedStatus = $derived(
		userTrove && !isLiveTroveStatus(userTrove.status) ? userTrove.status : null
	);

	// A redemption that pushed debt under MIN_DEBT leaves the trove zombie: the
	// protocol treats it as inactive and rejects adjustTrove, so both lever
	// up/down (which adjust under the flash loan) revert until debt is restored.
	const isZombie = $derived(userTrove?.isZombie === true);

	// Only leverage-opened troves (the leverage zapper is their manager) can use
	// the lever up/down flow; adjusting a plain borrow trove reverts. Gate the
	// tab on the subgraph's mightBeLeveraged flag.
	const tabs = $derived([
		{ id: 'colldebt', label: 'Update Loan' },
		{ id: 'rate', label: 'Interest Rate' },
		...(userTrove?.mightBeLeveraged && !isZombie ? [{ id: 'leverage', label: 'Leverage' }] : []),
		{ id: 'close', label: 'Close Loan' }
	]);

	// Loan view for the current trove. The placeholder branch below is a typed
	// fallback only — the template never renders loan data unless `userTrove`
	// exists (see the connect / loading / not-found gating), so users never see
	// these numbers; child routes only mount when a real trove is loaded.
	const loan = $derived.by<LoanView>(() => {
		if (userTrove) {
			return buildLoanView(
				userTrove,
				prices.getPrice(userTrove.collateralSymbol as CollateralSymbol)
			);
		}
		return {
			id: '0',
			troveId: '0',
			branchId: 0,
			collateralSymbol: 'ETH',
			collateralAmount: 5.0,
			debtAmount: 8500,
			interestRate: 5.5,
			batchManager: null,
			ltv: 69.4,
			liquidationPrice: 1870,
			riskLevel: 'medium'
		};
	});

	// Provide loan context to child routes
	setContext(LOAN_CONTEXT_KEY, {
		get trove() {
			return userTrove;
		},
		get loan() {
			return loan;
		}
	});

	// Redemption risk: how exposed this trove is to BOLD redemptions, which
	// consume the lowest interest-rate troves first. Null until bracket data
	// loads or when the branch has no debt.
	const redemptionRisk = $derived.by(() => {
		const inputs = protocolStats.getDebtInFront(loan.branchId, loan.interestRate);
		if (inputs === null || inputs.branchTotalDebt === 0n) return null;
		return getRedemptionRisk(
			Number(inputs.debtInFront) / 1e18,
			Number(inputs.branchTotalDebt) / 1e18
		);
	});

	// On a shutdown branch a loan can only be closed. Restrictions apply only
	// when a real trove is loaded — never for the mock fallback, or an ETH
	// shutdown would redirect users viewing the placeholder before data loads
	const isShutdown = $derived(
		userTrove ? shutdown.isBranchShutdown(userTrove.collateralIndex as BranchId) : false
	);

	$effect(() => {
		if (isShutdown && currentTab !== 'close') {
			goto(resolve('loan/close/') + page.url.search, { replace: true });
		}
	});

	// The tab ids are route segments under /loan; narrowing to them lets
	// resolve() check the destination is a real route.
	const LOAN_TABS = ['colldebt', 'rate', 'leverage', 'close'] as const;
	function isLoanTab(id: string): id is (typeof LOAN_TABS)[number] {
		return (LOAN_TABS as readonly string[]).includes(id);
	}

	function handleTabChange(tabId: string) {
		if (!isLoanTab(tabId)) return;
		if (isShutdown && tabId !== 'close') return;
		goto(resolve(`loan/${tabId}/`) + page.url.search);
	}
</script>

<Screen title="Manage Loan" subtitle="Adjust collateral, debt, interest rate, or close your loan">
	{#if !wallet.isConnected}
		<div class="loan-state">
			<p>Connect your wallet to manage your loan.</p>
			<Button variant="primary" onclick={() => wallet.connect()}>Connect Wallet</Button>
		</div>
	{:else if !userTrove && troves.loading}
		<div class="loan-state">
			<LoadingSpinner size="lg" />
			<span>Loading your loan…</span>
		</div>
	{:else if !userTrove && troves.error}
		<!-- A failed subgraph query isn't "no loan" -->
		<div class="loan-state">
			<p>Your loans couldn't be loaded.</p>
			<Button variant="primary" onclick={retryTroves}>Retry</Button>
		</div>
	{:else if !userTrove}
		<div class="loan-state">
			<p>No loan found for this account.</p>
			<Button variant="primary" onclick={() => goto(resolve('borrow/eth/'))}>Open a Position</Button
			>
		</div>
	{:else if closedStatus}
		<div class="loan-state">
			<p>{closedStatus === 'liquidated' ? 'This loan was liquidated.' : 'This loan is closed.'}</p>
			<Button variant="primary" onclick={() => goto(resolve('account/'))}>View Account</Button>
		</div>
	{:else}
		<!-- Loan Overview Card -->
		<div class="loan-card">
			<div class="loan-header">
				<div class="collateral-info">
					<TokenIcon symbol={loan.collateralSymbol} size="lg" />
					<div class="collateral-details">
						<span class="collateral-label">Collateral</span>
						<TokenAmount value={loan.collateralAmount} symbol={loan.collateralSymbol} size="lg" />
					</div>
				</div>
				{#if loan.riskLevel !== null}
					<RiskBadge level={loan.riskLevel} kind="liquidation" />
				{/if}
			</div>

			<div class="loan-stats">
				<div class="stat">
					<span class="stat-label">Debt</span>
					<TokenAmount value={loan.debtAmount} symbol="BOLD" />
				</div>
				<div class="stat">
					<span class="stat-label">Interest Rate</span>
					<Amount value={loan.interestRate} decimals={2} suffix="%" />
				</div>
				<div class="stat">
					<span class="stat-label">LTV</span>
					{#if loan.ltv !== null}
						<Amount value={loan.ltv} decimals={1} suffix="%" />
					{:else}
						<span>—</span>
					{/if}
				</div>
				<div class="stat">
					<span class="stat-label">Liquidation Price</span>
					<Amount value={loan.liquidationPrice} prefix="$" decimals={0} />
				</div>
				{#if redemptionRisk !== null}
					<div class="stat">
						<span class="stat-label" title="Loans with the lowest interest rate get redeemed first">
							Redemption Risk
						</span>
						<RiskBadge
							level={redemptionRisk === 'liquidatable' ? 'critical' : redemptionRisk}
							kind="redemption"
						/>
					</div>
				{/if}
			</div>
		</div>

		<!-- Branch shutdown notice: adjustments unavailable, close only -->
		{#if isShutdown}
			<div class="shutdown-alert">
				<Alert variant="error" title="Branch Shutdown">
					The {loan.collateralSymbol} branch is in shutdown mode. Loan adjustments are not available.
					You can only close your loan.
				</Alert>
			</div>
		{/if}

		{#if isZombie && !isShutdown}
			<div class="zombie-alert">
				<Alert variant="warning" title="Loan redeemed below the minimum">
					A redemption took this loan's debt under 2,000 BOLD, so the protocol has marked it
					inactive. Borrow enough to bring the debt back to at least 2,000 BOLD, or close the loan.
					Until then the interest rate is locked and leverage is unavailable.
				</Alert>
			</div>
		{/if}

		<!-- Tab Navigation (hidden on shutdown branches: close is the only action) -->
		{#if !isShutdown}
			<div class="tab-container">
				<Tabs {tabs} active={currentTab} onchange={handleTabChange} />
			</div>
		{/if}

		<!-- Tab Content -->
		<div class="tab-content">
			{@render children()}
		</div>
	{/if}
</Screen>

<style>
	.loan-state {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-16);
		padding: var(--space-48) var(--space-24);
		color: var(--color-content-alt);
		text-align: center;
	}

	.loan-card {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
		padding: var(--space-24);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		margin-bottom: var(--space-24);
	}

	.loan-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}

	.collateral-info {
		display: flex;
		align-items: center;
		gap: var(--space-16);
	}

	.collateral-details {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.collateral-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.loan-stats {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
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

	.shutdown-alert,
	.zombie-alert {
		margin-bottom: var(--space-24);
	}

	.tab-container {
		margin-bottom: var(--space-24);
	}

	.tab-content {
		max-width: 480px;
	}

	@media (max-width: 768px) {
		.loan-stats {
			grid-template-columns: repeat(2, 1fr);
		}
	}
</style>
