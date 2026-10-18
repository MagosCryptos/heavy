<script lang="ts" module>
	import { setContext, getContext } from 'svelte';
	import type { FormattedTrove } from '#lib/graphql/index.js';
	import type { LoanView } from '#lib/troves/loanView.js';
	import type { LoanMode } from '#lib/utils/loanMode.js';

	const LOAN_CONTEXT_KEY = 'loan';

	export interface LoanContext {
		trove: FormattedTrove | null;
		loan: LoanView;
		/** Whether the leverage zapper can lever this loan; null while unknown */
		leverable: boolean | null;
		/** The leverable read failed, and the subgraph doesn't flag the loan */
		leverableFailed: boolean;
		retryLeverable: () => void;
		/**
		 * Whether the loan's debt and collateral are from the last on-chain
		 * read, rather than the subgraph's (which lag) or an older read. What
		 * sizes or checks a transaction from them waits for this.
		 */
		liveFigures: boolean;
		/** Shown as a BOLD loan or as a Multiply position (display only) */
		mode: LoanMode;
		/** The tab /loan opens on; null while that isn't known yet */
		defaultTab: 'colldebt' | 'leverage' | null;
	}

	export function getLoanContext(): LoanContext {
		return getContext(LOAN_CONTEXT_KEY);
	}
</script>

<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Screen } from '#lib/components/layout/index.js';
	import { Tabs, TokenIcon, Alert, Button, LoadingSpinner } from '#lib/components/ui/index.js';
	import { Amount, RiskBadge, StalePriceNote, TokenAmount } from '#lib/components/display/index.js';
	import { ChainListedLoans } from '#lib/components/loans/index.js';
	import { troves, prices, shutdown, protocolStats, wallet } from '#lib/stores/index.js';
	import { buildLoanView } from '#lib/troves/loanView.js';
	import { isLiveTroveStatus } from '#lib/graphql/index.js';
	import { getBranchMCR, getLoanDetails, getRedemptionRisk } from '#lib/utils/risk.js';
	import { readLoanMode, writeLoanMode } from '#lib/utils/loanMode.js';
	import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
	import {
		txContext,
		getClaimCollateralSurplusFlowDefinition,
		getCollateralSurplus,
		describeFlowStartError,
		isLeverageZapperReceiver,
		type ClaimCollateralSurplusRequest
	} from '#lib/transactions/index.js';
	import { getAddressExplorerUrl, getTroveNftExplorerUrl } from '#lib/web3/explorer.js';
	import { isWethBranch } from '#lib/web3/env.js';
	import type { Address, BranchId, CollateralSymbol } from '#lib/types/index.js';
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

	// While the list comes from the chain, a loan the link names that the
	// chain's listing missed is looked up by its id; addTrove adds it only
	// if the account holds it
	let urlLookupPending = $state(false);
	let urlLookupKey: string | null = null;
	$effect(() => {
		if (troves.source !== 'chain' || troves.loading || userTrove) return;
		if (collParam === null || troveParam === null) return;
		const key = `${collParam}:${troveParam}`;
		if (urlLookupKey === key) return;
		urlLookupKey = key;
		const id = troveParam;
		untrack(() => {
			urlLookupPending = true;
			troves
				.addTrove(id)
				.catch((error) => console.error('Failed to look up the linked loan:', error))
				.finally(() => (urlLookupPending = false));
		});
	});

	function openAddedLoan(branchId: BranchId, id: string) {
		goto(resolve('loan/colldebt/') + `?coll=${branchId}&trove=${id}`);
	}

	// A link can name a loan that has since been closed or liquidated, and
	// the close tab lands here once its transaction confirms
	const closedStatus = $derived(
		userTrove && !isLiveTroveStatus(userTrove.status) ? userTrove.status : null
	);

	// A liquidation can leave collateral over, held for the owner per branch.
	// It could only be claimed from /account; upstream offers it here.
	const surplusBranch = $derived(
		closedStatus === 'liquidated' && userTrove ? (userTrove.collateralIndex as BranchId) : null
	);
	const surplus = new AsyncValue(
		() => {
			const account = wallet.address;
			const branchId = surplusBranch;
			return account && branchId !== null ? () => getCollateralSurplus(branchId, account) : null;
		},
		{ label: 'read collateral surplus' }
	);
	// The ETH branch holds and pays out WETH
	const surplusSymbol = $derived(
		surplusBranch !== null && isWethBranch(surplusBranch)
			? 'WETH'
			: (userTrove?.collateralSymbol ?? '')
	);
	let isClaiming = $state(false);
	let claimStartError = $state<string | null>(null);

	async function claimSurplus() {
		const account = wallet.address;
		if (!account || surplusBranch === null) return;
		isClaiming = true;
		claimStartError = null;
		try {
			const request: ClaimCollateralSurplusRequest = {
				flowId: 'claimCollateralSurplus',
				account,
				branchId: surplusBranch
			};
			await txContext.startFlow(request, getClaimCollateralSurplusFlowDefinition(request), {
				onSuccess: () => surplus.refresh()
			});
		} catch (error) {
			console.error('Failed to claim surplus:', error);
			claimStartError = describeFlowStartError(error);
		} finally {
			isClaiming = false;
		}
	}

	// A redemption that pushed debt under MIN_DEBT leaves the trove zombie: the
	// protocol treats it as inactive and rejects adjustTrove, so both lever
	// up/down (which adjust under the flash loan) revert until debt is restored.
	const isZombie = $derived(userTrove?.isZombie === true);

	// Redemptions since the owner's last change to the loan (upstream's
	// redeemed-loan notice), from the subgraph
	const redemptions = $derived(userTrove?.redemptions ?? null);
	const formatDay = (date: Date) =>
		date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

	// Lever up and down go through the leverage zapper, which can only act on
	// a trove whose receiver it is. That is every trove a zapper opened, every
	// loan this app opens included, not just the ones the subgraph flags
	// mightBeLeveraged; a trove opened directly on BorrowerOperations has no
	// receiver. Until the read lands, or if it fails, the flag stands in.
	const leverBranch = $derived(
		userTrove && !closedStatus ? (userTrove.collateralIndex as BranchId) : null
	);
	const leverTroveId = $derived(userTrove && !closedStatus ? userTrove.troveId : null);
	const canLever = new AsyncValue(
		() => {
			const branchId = leverBranch;
			const troveId = leverTroveId;
			return branchId !== null && troveId !== null
				? () => isLeverageZapperReceiver(branchId, BigInt(troveId))
				: null;
		},
		{ label: 'read whether the leverage zapper can lever the trove' }
	);
	const leverable = $derived(canLever.current ?? (userTrove?.mightBeLeveraged ? true : null));

	// Borrow or multiply view, as upstream's loan screen has: the choice made
	// for this loan, else the subgraph's guess from how it was opened
	let chosenModes = $state<Record<string, LoanMode>>({});
	const modeKey = $derived(userTrove ? `${userTrove.collateralIndex}:${userTrove.troveId}` : null);
	const mode = $derived.by<LoanMode>(() => {
		if (!userTrove || modeKey === null) return 'borrow';
		return (
			chosenModes[modeKey] ??
			readLoanMode(userTrove.collateralIndex, userTrove.troveId) ??
			(userTrove.mightBeLeveraged ? 'multiply' : 'borrow')
		);
	});

	// Upstream's loan card menu: a public link, the owner and the trove NFT.
	// /loan only shows the connected account's loans, so the link anyone
	// can open is the owner's account page, which lists this loan.
	let linkCopied = $state(false);
	let linkCopiedTimer: ReturnType<typeof setTimeout> | undefined;

	function publicLink(owner: Address): string {
		return new URL(`${resolve('account/')}?address=${owner}`, window.location.href).href;
	}

	async function copyPublicLink() {
		if (!wallet.address) return;
		try {
			await navigator.clipboard.writeText(publicLink(wallet.address));
			linkCopied = true;
			clearTimeout(linkCopiedTimer);
			linkCopiedTimer = setTimeout(() => (linkCopied = false), 2000);
		} catch (error) {
			// Denied permission or an insecure context: don't claim it worked
			console.error('Failed to copy the public link:', error);
		}
	}

	const shortAddress = (address: Address) => `${address.slice(0, 6)}…${address.slice(-4)}`;

	function toggleMode() {
		if (!userTrove || modeKey === null) return;
		const next: LoanMode = mode === 'multiply' ? 'borrow' : 'multiply';
		chosenModes[modeKey] = next;
		writeLoanMode(userTrove.collateralIndex, userTrove.troveId, next);
	}

	// A multiply position opens on its Leverage tab, once the zapper is known
	// to be able to lever it
	const defaultTab = $derived.by<'colldebt' | 'leverage' | null>(() => {
		if (mode !== 'multiply' || isZombie) return 'colldebt';
		if (leverable === true) return 'leverage';
		if (leverable === false || canLever.failed) return 'colldebt';
		return null;
	});

	const TAB_LABELS: Record<string, string> = {
		colldebt: 'Update Loan',
		rate: 'Interest Rate',
		leverage: 'Leverage',
		close: 'Close Loan'
	};
	const tabs = $derived(
		['colldebt', 'rate', ...(leverable === true && !isZombie ? ['leverage'] : []), 'close'].map(
			(id) => ({ id, label: TAB_LABELS[id]! })
		)
	);

	// Each tab is its own page: say which in the browser's tab, whether or not
	// this loan has the tab
	const tabTitle = $derived(
		TAB_LABELS[currentTab] ? `${TAB_LABELS[currentTab]} - Manage Loan` : 'Manage Loan'
	);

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
		},
		get leverable() {
			return leverable;
		},
		get leverableFailed() {
			return canLever.failed && leverable === null;
		},
		retryLeverable: () => canLever.refresh(),
		get liveFigures() {
			return userTrove?.figures === 'live';
		},
		get mode() {
			return mode;
		},
		get defaultTab() {
			return defaultTab;
		}
	} satisfies LoanContext);

	// What the multiply view shows: the equity in collateral terms and the
	// leverage (upstream's "Net value"), with the collateral as exposure
	const loanDetails = $derived(
		getLoanDetails(
			loan.collateralAmount,
			loan.debtAmount,
			loan.interestRate,
			getBranchMCR(loan.branchId),
			prices.getPrice(loan.collateralSymbol as CollateralSymbol) ?? null
		)
	);
	const leverageFactor = $derived(
		loanDetails.leverageFactor !== null && Number.isFinite(loanDetails.leverageFactor)
			? loanDetails.leverageFactor
			: null
	);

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

<Screen
	title="Manage Loan"
	documentTitle={tabTitle}
	subtitle="Adjust collateral, debt, interest rate, or close your loan"
>
	{#if !wallet.isConnected}
		<div class="loan-state">
			<p>Connect your wallet to manage your loan.</p>
			<Button variant="primary" onclick={() => wallet.connect()}>Connect Wallet</Button>
		</div>
	{:else if !userTrove && (troves.loading || urlLookupPending)}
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
	{:else if !userTrove && troves.source === 'chain'}
		<div class="loan-state">
			<p>
				{collParam !== null && troveParam !== null
					? "This loan isn't among the ones found on the chain for this account."
					: 'No loan was found on the chain for this account.'}
			</p>
			<ChainListedLoans onadded={openAddedLoan} />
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
			{#if closedStatus === 'liquidated'}
				{#if surplus.current !== null && surplus.current > 0n}
					<div class="surplus">
						<span class="stat-label">Remaining collateral</span>
						<TokenAmount value={surplus.current} symbol={surplusSymbol} size="lg" />
						<p class="surplus-note">
							Collateral left over after the liquidation can be claimed back. If several of your
							loans on this branch were liquidated, this claims what is left of all of them.
						</p>
						{#if claimStartError}
							<Alert variant="error">{claimStartError}</Alert>
						{/if}
						<Button variant="primary" onclick={claimSurplus} disabled={isClaiming}>
							Claim remaining collateral
						</Button>
					</div>
				{:else if surplus.failed}
					<p>Couldn't check for collateral left over from the liquidation.</p>
					<Button variant="secondary" size="sm" onclick={() => surplus.refresh()}>Retry</Button>
				{/if}
			{/if}
			<Button
				variant={surplus.current ? 'secondary' : 'primary'}
				onclick={() => goto(resolve('account/'))}>View Account</Button
			>
		</div>
	{:else}
		<!-- Loan Overview Card -->
		<div class="loan-card">
			<div class="loan-header">
				<div class="collateral-info">
					<TokenIcon symbol={loan.collateralSymbol} size="lg" />
					<div class="collateral-details">
						{#if mode === 'multiply'}
							<span class="collateral-label">Multiply · Net value</span>
							<div class="net-value">
								{#if loanDetails.depositPreLeverage !== null}
									<TokenAmount
										value={loanDetails.depositPreLeverage}
										symbol={loan.collateralSymbol}
										size="lg"
									/>
								{:else}
									<span>—</span>
								{/if}
								{#if leverageFactor !== null}
									<span class="leverage-factor">{leverageFactor.toFixed(1)}x</span>
								{/if}
							</div>
						{:else}
							<span class="collateral-label">BOLD loan · Collateral</span>
							<TokenAmount value={loan.collateralAmount} symbol={loan.collateralSymbol} size="lg" />
						{/if}
					</div>
				</div>
				{#if loan.riskLevel !== null}
					<RiskBadge level={loan.riskLevel} kind="liquidation" />
				{/if}
			</div>

			<div class="loan-stats">
				{#if mode === 'multiply'}
					<div class="stat">
						<span class="stat-label">Exposure</span>
						<TokenAmount value={loan.collateralAmount} symbol={loan.collateralSymbol} />
					</div>
				{/if}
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
					<StalePriceNote symbol={loan.collateralSymbol as CollateralSymbol} />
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

			<div class="loan-mode">
				<div class="loan-links">
					{#if wallet.address}
						<button
							type="button"
							class="loan-link"
							title="A link to this account's positions, which anyone can open"
							onclick={copyPublicLink}>{linkCopied ? 'Copied' : 'Copy public link'}</button
						>
						<a
							class="loan-link"
							href={getAddressExplorerUrl(wallet.address)}
							target="_blank"
							rel="noopener noreferrer">Owner {shortAddress(wallet.address)} ↗</a
						>
					{/if}
					<a
						class="loan-link"
						href={getTroveNftExplorerUrl(loan.branchId, loan.troveId)}
						target="_blank"
						rel="noopener noreferrer">NFT ↗</a
					>
				</div>
				<Button variant="tertiary" size="sm" onclick={toggleMode}>
					{mode === 'multiply' ? 'Show as BOLD loan' : 'Show as Multiply position'}
				</Button>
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

		{#if redemptions && !isShutdown}
			<div class="redemption-alert">
				<Alert
					variant="info"
					title={userTrove?.debt === 0n ? 'Loan fully redeemed' : 'Loan partially redeemed'}
				>
					<p>
						{redemptions.count}
						{redemptions.count === 1 ? 'redemption' : 'redemptions'} since your last change to this loan,
						on
						<time datetime={redemptions.since.toISOString()}>{formatDay(redemptions.since)}</time>:
						<Amount value={redemptions.debt} /> BOLD repaid in exchange for
						<Amount value={redemptions.coll} decimals={4} />
						{loan.collateralSymbol}.
					</p>
					<p>
						When BOLD trades under $1, anyone can redeem it for collateral, starting with the loans
						with the lowest interest rates. A redemption lowers a loan's debt and collateral by the
						same value.
					</p>
				</Alert>
			</div>
		{/if}

		{#if userTrove?.figures === 'failed'}
			<div class="figures-alert">
				<Alert variant="warning" title="Couldn’t refresh this loan’s on-chain figures">
					<p>
						The debt and collateral shown may be out of date. Changes to the loan that depend on
						them are paused until they load.
					</p>
					<Button variant="secondary" size="sm" onclick={() => troves.fetchLiveData()}>
						Retry
					</Button>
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
				<Tabs {tabs} active={currentTab} onchange={handleTabChange} panelId="loan-panel" />
			</div>
		{/if}

		<!-- Tab Content -->
		<div
			class="tab-content"
			id="loan-panel"
			role={isShutdown ? undefined : 'tabpanel'}
			aria-labelledby={isShutdown ? undefined : `loan-panel-tab-${currentTab}`}
		>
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

	.surplus {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-12);
		max-width: 420px;
		padding: var(--space-24);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.surplus-note {
		margin: 0;
		font-size: var(--text-sm);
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
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: var(--space-12);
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

	.net-value {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: var(--space-12);
	}

	.leverage-factor {
		font-size: var(--text-lg);
		font-weight: var(--weight-medium);
	}

	.loan-mode {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-8);
	}

	.loan-links {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4) var(--space-12);
	}

	.loan-link {
		padding: 0;
		font: inherit;
		font-size: var(--text-sm);
		color: var(--color-content-alt);
		text-decoration: none;
		background: none;
		border: none;
		cursor: pointer;
	}

	.loan-link:hover {
		color: var(--color-content);
		text-decoration: underline;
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
	.redemption-alert,
	.figures-alert,
	.zombie-alert {
		margin-bottom: var(--space-24);
	}

	.figures-alert p {
		margin-bottom: var(--space-12);
	}

	.redemption-alert p {
		margin: 0;
	}

	.redemption-alert p + p {
		margin-top: var(--space-8);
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
