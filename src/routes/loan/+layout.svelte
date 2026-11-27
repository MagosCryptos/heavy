<script lang="ts" module>
	import { setContext, getContext } from 'svelte';
	import type { LoanContext } from '#lib/models/loan/loanView.js';

	const LOAN_CONTEXT_KEY = 'loan';

	export function getLoanContext(): LoanContext {
		return getContext(LOAN_CONTEXT_KEY);
	}
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Screen, ConnectWalletButton } from '#lib/components/layout/index.js';
	import { Tabs, TokenIcon, Alert, Button, LoadingSpinner } from '#lib/components/ui/index.js';
	import { Amount, RiskBadge, StalePriceNote, TokenAmount } from '#lib/components/display/index.js';
	import { ChainListedLoans } from '#lib/components/loans/index.js';
	import { troves, protocolStats, wallet } from '#lib/stores/index.js';
	import { LoanScreen } from '#lib/models/loan/loanScreen.svelte.js';
	import { namesLoanByTrove } from '#lib/models/loan/loanRoute.js';
	import { txContext, claimCollateralSurplusFlow, FlowAction } from '#lib/transactions/index.js';
	import { getAddressExplorerUrl, getTroveNftExplorerUrl } from '#lib/models/facts/explorer.js';
	import { shortAddress } from '#lib/utils/format.js';
	import type { Address, BranchId, CollateralSymbol } from '#lib/types/index.js';
	import type { Snippet } from 'svelte';

	let { children }: { children: Snippet } = $props();

	const screen = new LoanScreen(() => page.url);
	// Provide loan context to child routes
	setContext(LOAN_CONTEXT_KEY, screen satisfies LoanContext);

	// Interest-rate brackets feed the redemption-risk badge; the loan page can
	// be entered directly, so fetch once if the dashboard hasn't.
	onMount(() => {
		if (!protocolStats.lastUpdated) protocolStats.fetchStats();
	});

	function openAddedLoan(branchId: BranchId, id: string) {
		goto(resolve('loan/colldebt/') + `?coll=${branchId}&trove=${id}`);
	}

	const submit = new FlowAction();

	async function claimSurplus() {
		const account = wallet.address;
		const request = account ? screen.surplusClaim(account) : null;
		if (!request) return;
		await submit.run('claim surplus', async () => {
			await txContext.startFlow(request, claimCollateralSurplusFlow);
		});
	}

	const formatDay = (date: Date) =>
		date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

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

	$effect(() => {
		if (screen.isShutdown && screen.currentTab !== 'close') {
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
		if (screen.isShutdown && tabId !== 'close') return;
		goto(resolve(`loan/${tabId}/`) + page.url.search);
	}
</script>

<Screen
	title="Manage Loan"
	documentTitle={screen.tabTitle}
	subtitle="Adjust collateral, debt, interest rate, or close your loan"
>
	{#if !wallet.isConnected}
		<div class="loan-state">
			<p>Connect your wallet to manage your loan.</p>
			<ConnectWalletButton size="md" />
		</div>
	{:else if !screen.trove && (troves.loading || screen.lookupPending)}
		<div class="loan-state">
			<LoadingSpinner size="lg" />
			<span>Loading your loan…</span>
		</div>
	{:else if !screen.trove && troves.error}
		<!-- A failed subgraph query isn't "no loan" -->
		<div class="loan-state">
			<p>Your loans couldn't be loaded.</p>
			<Button variant="primary" onclick={() => screen.retryTroves()}>Retry</Button>
		</div>
	{:else if !screen.trove && troves.source === 'chain'}
		<div class="loan-state">
			<p>
				{namesLoanByTrove(screen.link)
					? "This loan isn't among the ones found on the chain for this account."
					: 'No loan was found on the chain for this account.'}
			</p>
			<ChainListedLoans onadded={openAddedLoan} />
		</div>
	{:else if !screen.trove}
		<div class="loan-state">
			<p>No loan found for this account.</p>
			<Button variant="primary" onclick={() => goto(resolve('borrow/eth/'))}>
				Open a Position
			</Button>
		</div>
	{:else if screen.closedStatus}
		<div class="loan-state">
			<p>
				{screen.closedStatus === 'liquidated'
					? 'This loan was liquidated.'
					: 'This loan is closed.'}
			</p>
			{#if screen.closedStatus === 'liquidated'}
				{#if screen.surplus.current !== null && screen.surplus.current > 0n}
					<div class="surplus">
						<span class="stat-label">Remaining collateral</span>
						<TokenAmount value={screen.surplus.current} symbol={screen.surplusSymbol} size="lg" />
						<p class="surplus-note">
							Collateral left over after the liquidation can be claimed back. If several of your
							loans on this branch were liquidated, this claims what is left of all of them.
						</p>
						{#if submit.error}
							<Alert variant="error">{submit.error}</Alert>
						{/if}
						<Button variant="primary" onclick={claimSurplus} disabled={submit.isSubmitting}>
							Claim remaining collateral
						</Button>
					</div>
				{:else if screen.surplus.failed}
					<p>Couldn't check for collateral left over from the liquidation.</p>
					<Button variant="secondary" size="sm" onclick={() => screen.surplus.refresh()}>
						Retry
					</Button>
				{/if}
			{/if}
			<Button
				variant={screen.surplus.current ? 'secondary' : 'primary'}
				onclick={() => goto(resolve('account/'))}
			>
				View Account
			</Button>
		</div>
	{:else if screen.view && screen.leveraged}
		{@const loan = screen.view}
		{@const leveraged = screen.leveraged}
		<!-- Loan Overview Card -->
		<div class="loan-card">
			<div class="loan-header">
				<div class="collateral-info">
					<TokenIcon symbol={loan.collateralSymbol} size="lg" />
					<div class="collateral-details">
						{#if screen.mode === 'multiply'}
							<span class="collateral-label">Multiply · Net value</span>
							<div class="net-value">
								{#if leveraged.netValue !== null}
									<TokenAmount
										value={leveraged.netValue}
										symbol={loan.collateralSymbol}
										size="lg"
									/>
								{:else}
									<span>—</span>
								{/if}
								{#if leveraged.leverage !== null}
									<span class="leverage-factor">{leveraged.leverage.toFixed(1)}x</span>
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
				{#if screen.mode === 'multiply'}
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
				{#if screen.redemptionRisk !== null}
					<div class="stat">
						<span class="stat-label" title="Loans with the lowest interest rate get redeemed first">
							Redemption Risk
						</span>
						<RiskBadge level={screen.redemptionRisk} kind="redemption" />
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
							onclick={copyPublicLink}
						>
							{linkCopied ? 'Copied' : 'Copy public link'}
						</button>
						<a
							class="loan-link"
							href={getAddressExplorerUrl(wallet.address)}
							target="_blank"
							rel="noopener noreferrer"
						>
							Owner {shortAddress(wallet.address)} ↗
						</a>
					{/if}
					<a
						class="loan-link"
						href={getTroveNftExplorerUrl(loan.branchId, loan.troveId)}
						target="_blank"
						rel="noopener noreferrer"
					>
						NFT ↗
					</a>
				</div>
				<Button variant="tertiary" size="sm" onclick={() => screen.toggleMode()}>
					{screen.mode === 'multiply' ? 'Show as BOLD loan' : 'Show as Multiply position'}
				</Button>
			</div>
		</div>

		<!-- Branch shutdown notice: adjustments unavailable, close only -->
		{#if screen.isShutdown}
			<div class="shutdown-alert">
				<Alert variant="error" title="Branch Shutdown">
					The {loan.collateralSymbol} branch is in shutdown mode. Loan adjustments are not available.
					You can only close your loan.
				</Alert>
			</div>
		{/if}

		{#if screen.redemptions && !screen.isShutdown}
			<div class="redemption-alert">
				<Alert
					variant="info"
					title={screen.trove?.debt === 0n ? 'Loan fully redeemed' : 'Loan partially redeemed'}
				>
					<p>
						{screen.redemptions.count}
						{screen.redemptions.count === 1 ? 'redemption' : 'redemptions'} since your last change to
						this loan, on
						<time datetime={screen.redemptions.since.toISOString()}>
							{formatDay(screen.redemptions.since)}
						</time>:
						<Amount value={screen.redemptions.debt} /> BOLD repaid in exchange for
						<Amount value={screen.redemptions.coll} decimals={4} />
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

		{#if screen.trove?.figures === 'failed'}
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

		{#if screen.isZombie && !screen.isShutdown}
			<div class="zombie-alert">
				<Alert variant="warning" title="Loan redeemed below the minimum">
					A redemption took this loan's debt under 2,000 BOLD, so the protocol has marked it
					inactive. Borrow enough to bring the debt back to at least 2,000 BOLD, or close the loan.
					Until then the interest rate is locked and leverage is unavailable.
				</Alert>
			</div>
		{/if}

		<!-- Tab Navigation (hidden on shutdown branches: close is the only action) -->
		{#if !screen.isShutdown}
			<div class="tab-container">
				<Tabs
					tabs={screen.tabs}
					active={screen.currentTab}
					onchange={handleTabChange}
					panelId="loan-panel"
				/>
			</div>
		{/if}

		<!-- Tab Content -->
		<div
			class="tab-content"
			id="loan-panel"
			role={screen.isShutdown ? undefined : 'tabpanel'}
			aria-labelledby={screen.isShutdown ? undefined : `loan-panel-tab-${screen.currentTab}`}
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
