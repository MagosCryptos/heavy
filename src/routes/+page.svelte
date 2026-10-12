<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Screen } from '#lib/components/layout/index.js';
	import { PositionCard, Amount, StatCard } from '#lib/components/display/index.js';
	import { Alert, Button, TokenIcon, LoadingSpinner } from '#lib/components/ui/index.js';
	import { RedemptionShieldedBanner } from '#lib/components/banners/index.js';
	import { ChainListedLoans } from '#lib/components/loans/index.js';
	import {
		wallet,
		positions,
		prices,
		pools,
		troves,
		protocolStats,
		liquityStats,
		sbold
	} from '#lib/stores/index.js';
	import { isSboldEnabled, isYboldEnabled, yboldLink } from '#lib/sbold/index.js';
	import type { CollateralSymbol } from '#lib/types/index.js';
	import { buildLoanView } from '#lib/utils/loanView.js';
	import { formatTvl } from '#lib/utils/format.js';
	import { httpsUrl } from '#lib/utils/safeUrl.js';
	import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
	import { fetchAirdropVaults, isAirdropVaultsEnabled } from '#lib/earn/airdropVaults.js';

	const showSbold = isSboldEnabled();
	const showYbold = isYboldEnabled();

	// Fetch protocol stats on page load
	$effect(() => {
		protocolStats.fetchStats();
		liquityStats.fetchStats();
		if (showSbold) sbold.fetchStats();
	});

	// Fetch user positions when wallet connects
	$effect(() => {
		if (wallet.isConnected && wallet.address) {
			positions.fetchEarnPositions();
			troves.fetchTroves(wallet.address);
		} else {
			positions.clear();
			troves.clear();
		}
	});

	// Map troves to borrow position cards. Without a price, LTV and risk show
	// as unknown rather than as 0% and a guess.
	const borrowPositionCards = $derived(
		troves.activeTroves.map((t) => {
			const view = buildLoanView(t, prices.getPrice(t.collateralSymbol as CollateralSymbol));
			return {
				type: 'borrow' as const,
				collateralSymbol: t.collateralSymbol,
				collateralAmount: view.collateralAmount,
				debtAmount: view.debtAmount,
				interestRate: view.interestRate,
				ltv: view.ltv,
				riskLevel: view.riskLevel,
				href: resolve('loan/colldebt/') + `?coll=${t.collateralIndex}&trove=${t.troveId}`
			};
		})
	);

	// Map earn positions to PositionCard format
	const earnPositionCards = $derived(
		positions.earnPositions
			.filter((p) => p.deposit > 0n)
			.map((p) => ({
				type: 'earn' as const,
				collateralSymbol: p.symbol,
				depositAmount: Number(p.deposit) / 1e18,
				earnedAmount: Number(p.collGain) / 1e18,
				apr: liquityStats.getSpApy(p.symbol as CollateralSymbol),
				href: resolve('/earn/[pool]', { pool: p.symbol.toLowerCase() })
			}))
	);

	// Combined loading state
	const isLoadingPositions = $derived(positions.earnLoading || troves.loading);

	// Check if user has any positions
	const hasPositions = $derived(borrowPositionCards.length > 0 || earnPositionCards.length > 0);

	// What couldn't be loaded. A failed read isn't "no positions", and the
	// cards that did load may be only some of them.
	const positionsError = $derived(
		[troves.error && 'loans', positions.earnError && 'stability pool deposits']
			.filter(Boolean)
			.join(' and ')
	);

	function retryPositions() {
		if (!wallet.address) return;
		if (troves.error) troves.fetchTroves(wallet.address);
		if (positions.earnError) positions.fetchEarnPositions();
	}

	// Debt-weighted average branch interest rate from the stats API
	function formatAvgRate(symbol: CollateralSymbol): string {
		const rate = liquityStats.getAvgInterestRate(symbol);
		return rate === null ? '—' : `${rate.toFixed(1)}% avg`;
	}

	// Max LTV is the inverse of the branch's minimum collateral ratio, which the
	// stats store already reads from the subgraph — hardcoding "90.9%" / "83.3%"
	// baked in today's parameters and would keep displaying them after a
	// governance change to an MCR.
	function formatMaxLtv(symbol: CollateralSymbol): string {
		const mcrPercent = protocolStats.getBranchStats(symbol)?.minCollRatio;
		if (!mcrPercent || mcrPercent <= 0) return '—';
		return `${(100 / (mcrPercent / 100)).toFixed(1)}%`;
	}

	// Collateral data with real prices and stats
	const collaterals = $derived([
		{
			symbol: 'ETH',
			name: 'Ethereum',
			interestRate: formatAvgRate('ETH'),
			maxLtv: formatMaxLtv('ETH'),
			price: prices.formattedPrices.ETH,
			totalDebt: protocolStats.getFormattedBranchDebt('ETH'),
			activeTroves: protocolStats.getBranchStats('ETH')?.activeTroves ?? 0
		},
		{
			symbol: 'WSTETH',
			name: 'Lido Staked ETH',
			interestRate: formatAvgRate('WSTETH'),
			maxLtv: formatMaxLtv('WSTETH'),
			price: prices.formattedPrices.WSTETH,
			totalDebt: protocolStats.getFormattedBranchDebt('WSTETH'),
			activeTroves: protocolStats.getBranchStats('WSTETH')?.activeTroves ?? 0
		},
		{
			symbol: 'RETH',
			name: 'Rocket Pool ETH',
			interestRate: formatAvgRate('RETH'),
			maxLtv: formatMaxLtv('RETH'),
			price: prices.formattedPrices.RETH,
			totalDebt: protocolStats.getFormattedBranchDebt('RETH'),
			activeTroves: protocolStats.getBranchStats('RETH')?.activeTroves ?? 0
		}
	]);

	// Earn pools with real TVL and APRs
	const earnPoolsData = $derived([
		{
			symbol: 'ETH',
			name: 'ETH Stability Pool',
			apr: liquityStats.getSpApy('ETH'),
			aprWeekly: liquityStats.getSpApy7d('ETH'),
			poolSize: formatTvl(pools.getPool('ETH')?.totalDeposits)
		},
		{
			symbol: 'WSTETH',
			name: 'wstETH Stability Pool',
			apr: liquityStats.getSpApy('WSTETH'),
			aprWeekly: liquityStats.getSpApy7d('WSTETH'),
			poolSize: formatTvl(pools.getPool('WSTETH')?.totalDeposits)
		},
		{
			symbol: 'RETH',
			name: 'rETH Stability Pool',
			apr: liquityStats.getSpApy('RETH'),
			aprWeekly: liquityStats.getSpApy7d('RETH'),
			poolSize: formatTvl(pools.getPool('RETH')?.totalDeposits)
		}
	]);

	// The vaults' weekly APRs and yBOLD's TVL come from the stats API; sBOLD's
	// TVL and weighted APR from the vault itself, as on the earn page
	const sboldApi = $derived(liquityStats.stats?.sBOLD ?? null);
	const yboldApi = $derived(liquityStats.stats?.yBOLD ?? null);

	// Partner vaults with airdrop rewards, listed under the earn table; none
	// when the list is off, empty or couldn't be loaded
	const airdropVaults = new AsyncValue(
		() => (isAirdropVaultsEnabled() ? () => fetchAirdropVaults() : null),
		{ label: 'fetch airdrop vaults' }
	);

	// Other places BOLD earns, as the stats API lists them. Its links are
	// external JSON, so only https ones become links.
	const yieldSources = $derived(
		(liquityStats.stats?.boldYield ?? []).map((source) => ({
			...source,
			link: httpsUrl(source.link)
		}))
	);
</script>

<Screen title="Dashboard">
	<!-- Protocol Stats Section -->
	<section class="stats-section">
		<StatCard label="Total BOLD Minted">
			{protocolStats.loading ? '…' : `$${protocolStats.formattedTotalDebt ?? '-'}`}
		</StatCard>
		<StatCard label="Active Troves">
			{protocolStats.loading ? '…' : (protocolStats.stats?.totalActiveTroves?.toString() ?? '-')}
		</StatCard>
		<StatCard label="Collateral Types" secondary="ETH, wstETH, rETH">3</StatCard>
	</section>

	<!-- Positions Section -->
	<section class="section">
		<div class="section-header">
			<h2 class="section-title">Your Positions</h2>
		</div>
		{#if !wallet.isConnected}
			<div class="empty-state">
				<p>Connect your wallet to view your positions</p>
				<Button variant="primary" onclick={() => wallet.connect()}>Connect Wallet</Button>
			</div>
		{:else if isLoadingPositions}
			<div class="loading-state">
				<LoadingSpinner label="Loading positions..." />
			</div>
		{:else}
			{#if positionsError}
				<div class="positions-error">
					<Alert variant="error" title="Couldn't load your positions">
						Your {positionsError} couldn't be loaded, so this list may be incomplete.
					</Alert>
					<Button variant="secondary" size="sm" onclick={retryPositions}>Retry</Button>
				</div>
			{/if}
			<ChainListedLoans />
			{#if hasPositions}
				<div class="positions-grid">
					{#each borrowPositionCards as position (position.href)}
						<PositionCard {...position} />
					{/each}
					{#each earnPositionCards as position (position.href)}
						<PositionCard {...position} />
					{/each}
				</div>
			{:else if !positionsError && !(troves.source === 'chain' && troves.unlistedCount > 0)}
				<div class="empty-state">
					<p>You don't have any positions yet.</p>
					<Button variant="primary" onclick={() => goto(resolve('borrow/eth/'))}>
						Open a Position
					</Button>
				</div>
			{/if}
		{/if}
	</section>

	<!-- Borrow Section -->
	<section class="section">
		<div class="section-header">
			<h2 class="section-title">Borrow BOLD</h2>
			<p class="section-subtitle">Deposit collateral and borrow BOLD stablecoin</p>
		</div>
		<!-- Upstream mounts this on the home borrow table only -->
		<RedemptionShieldedBanner />
		<div class="table-container">
			<table class="table">
				<thead>
					<tr>
						<th>Collateral</th>
						<th>Price</th>
						<th>Interest Rate</th>
						<th>Max LTV</th>
						<th>Total Debt</th>
						<th></th>
					</tr>
				</thead>
				<tbody>
					{#each collaterals as coll (coll.symbol)}
						<tr>
							<td>
								<div class="collateral-cell">
									<TokenIcon symbol={coll.symbol} size="sm" />
									<div class="collateral-info">
										<span class="collateral-name">{coll.name}</span>
										<span class="collateral-symbol">{coll.symbol}</span>
									</div>
									{#if pools.isBranchShielded(coll.symbol as CollateralSymbol)}
										<span
											class="shielded-badge"
											title="The Stability Pool covers this branch's entire debt"
										>
											<svg
												xmlns="http://www.w3.org/2000/svg"
												width="14"
												height="14"
												viewBox="0 0 24 24"
												fill="none"
												stroke="currentColor"
												stroke-width="2"
												stroke-linecap="round"
												stroke-linejoin="round"
											>
												<path
													d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"
												/>
												<path d="m9 12 2 2 4-4" />
											</svg>
											Redemption shielded
										</span>
									{/if}
								</div>
							</td>
							<td>
								{#if coll.price !== undefined}
									${coll.price.toLocaleString(undefined, { maximumFractionDigits: 2 })}
									{#if prices.isStale(coll.symbol as CollateralSymbol)}
										<span
											class="stale-price"
											title="The oracle couldn't be read. This is the last price the protocol recorded."
										>
											last recorded
										</span>
									{/if}
								{:else if prices.loading}
									<LoadingSpinner size="sm" />
								{:else}
									-
								{/if}
							</td>
							<td>{coll.interestRate}</td>
							<td>{coll.maxLtv}</td>
							<td>
								{#if protocolStats.loading}
									<LoadingSpinner size="sm" />
								{:else}
									{coll.totalDebt} BOLD
								{/if}
							</td>
							<td>
								<Button
									variant="secondary"
									size="sm"
									onclick={() => goto(resolve(`borrow/${coll.symbol.toLowerCase()}/`))}
								>
									Borrow
								</Button>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</section>

	<!-- Earn Section -->
	<section class="section">
		<div class="section-header">
			<h2 class="section-title">Earn Rewards</h2>
			<p class="section-subtitle">Deposit BOLD to earn liquidation rewards</p>
		</div>
		<div class="table-container">
			<table class="table">
				<thead>
					<tr>
						<th>Pool</th>
						<th>APR</th>
						<th>7d APR</th>
						<th>TVL</th>
						<th></th>
					</tr>
				</thead>
				<tbody>
					{#each earnPoolsData as pool (pool.symbol)}
						<tr>
							<td>
								<div class="collateral-cell">
									<TokenIcon symbol={pool.symbol} size="sm" />
									<span class="pool-name">{pool.name}</span>
								</div>
							</td>
							<td class="apr">
								{#if pool.apr === null}
									—
								{:else}
									<Amount value={pool.apr} decimals={1} suffix="%" />
								{/if}
							</td>
							<td>
								{#if pool.aprWeekly === null}
									—
								{:else}
									<Amount value={pool.aprWeekly} decimals={1} suffix="%" />
								{/if}
							</td>
							<td>
								{#if pools.loading}
									<LoadingSpinner size="sm" />
								{:else}
									{pool.poolSize}
								{/if}
							</td>
							<td>
								<Button
									variant="secondary"
									size="sm"
									onclick={() => goto(resolve(`earn/${pool.symbol.toLowerCase()}/`))}
								>
									Deposit
								</Button>
							</td>
						</tr>
					{/each}
					{#if showSbold}
						<tr>
							<td>
								<div class="collateral-cell">
									<TokenIcon symbol="BOLD" size="sm" />
									<div class="collateral-info">
										<span class="collateral-name">sBOLD Vault</span>
										<span class="collateral-symbol">K3 Capital</span>
									</div>
								</div>
							</td>
							<td class="apr">
								{#if sbold.apr !== null && sbold.apr > 0}
									<Amount value={sbold.apr} decimals={1} suffix="%" />
								{:else}
									—
								{/if}
							</td>
							<td>
								<Amount value={sboldApi?.weeklyApr ?? null} units={16} decimals={1} suffix="%" />
							</td>
							<td>
								{#if sbold.totalBold === null && sbold.statsLoading}
									<LoadingSpinner size="sm" />
								{:else}
									{formatTvl(sbold.totalBold)}
								{/if}
							</td>
							<td>
								<Button variant="secondary" size="sm" onclick={() => goto(resolve('earn/sbold/'))}>
									Deposit
								</Button>
							</td>
						</tr>
					{/if}
					{#if showYbold}
						<tr>
							<td>
								<div class="collateral-cell">
									<TokenIcon symbol="BOLD" size="sm" />
									<div class="collateral-info">
										<span class="collateral-name">yBOLD Vault</span>
										<span class="collateral-symbol">Yearn</span>
									</div>
								</div>
							</td>
							<td class="apr">—</td>
							<td>
								<Amount value={yboldApi?.weeklyApr ?? null} units={16} decimals={1} suffix="%" />
							</td>
							<td>{formatTvl(yboldApi?.tvl)}</td>
							<td>
								<a
									class="row-link"
									href={yboldLink(yboldApi?.link)}
									target="_blank"
									rel="noopener noreferrer"
								>
									Yearn ↗
								</a>
							</td>
						</tr>
					{/if}
				</tbody>
			</table>
		</div>
		{#if airdropVaults.current?.length}
			<ul class="airdrop-vaults" aria-label="Airdrop vaults">
				{#each airdropVaults.current as vault, i (i)}
					<li class="airdrop-vault">
						<span class="airdrop-vault-name">
							{#if vault.icon}
								<img src={vault.icon} alt="" width="18" height="18" />
							{/if}
							{vault.name}
						</span>
						<a
							class="row-link"
							href={vault.link}
							target="_blank"
							rel="noopener noreferrer"
							title="Earn on {vault.name}"
						>
							Earn ↗
						</a>
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	{#if yieldSources.length > 0}
		<section class="section">
			<div class="section-header">
				<h2 class="section-title">Top External Yield</h2>
				<p class="section-subtitle">Earn on BOLD outside Liquity</p>
			</div>
			<div class="table-container">
				<table class="table yield-table">
					<thead>
						<tr>
							<th>Source</th>
							<th><abbr title="Annual Percentage Rate over the last 7 days">7d APR</abbr></th>
							<th>TVL</th>
							<th></th>
						</tr>
					</thead>
					<tbody>
						{#each yieldSources as source, i (i)}
							<tr>
								<td class="pool-name">{source.protocol} {source.asset}</td>
								<td class="apr">
									<Amount value={source.weeklyApr} units={16} decimals={1} suffix="%" />
								</td>
								<td>{formatTvl(source.tvl)}</td>
								<td>
									{#if source.link}
										<a
											class="row-link"
											href={source.link}
											target="_blank"
											rel="noopener noreferrer"
										>
											Visit ↗
										</a>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<a
				class="more-link"
				href="https://dune.com/liquity/liquity-v2-yields"
				target="_blank"
				rel="noopener noreferrer"
			>
				All yield sources on Dune ↗
			</a>
		</section>
	{/if}
</Screen>

<style>
	.stats-section {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
		gap: var(--space-16);
	}

	.section {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
	}

	.shielded-badge {
		display: inline-flex;
		align-items: center;
		gap: var(--space-4);
		font-size: var(--text-xs);
		font-weight: var(--weight-medium);
		color: var(--color-positive);
		white-space: nowrap;
	}

	.stale-price {
		display: block;
		font-size: var(--text-xs);
		color: var(--color-warning);
		white-space: nowrap;
	}

	.section-header {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.section-title {
		font-size: var(--text-xl);
		font-weight: var(--weight-semibold);
		margin: 0;
	}

	.section-subtitle {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
		margin: 0;
	}

	.positions-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
		gap: var(--space-16);
	}

	.positions-error {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-8);
		margin-bottom: var(--space-16);
	}

	.empty-state,
	.loading-state {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--space-16);
		padding: var(--space-48);
		background-color: var(--color-surface);
		border: 1px dashed var(--color-border);
		border-radius: var(--radius-lg);
		text-align: center;
	}

	.empty-state p {
		color: var(--color-content-alt);
		margin: 0;
	}

	.table-container {
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		overflow: hidden;
	}

	.table {
		width: 100%;
		border-collapse: collapse;
	}

	.table th,
	.table td {
		padding: var(--space-16);
		text-align: left;
	}

	.table th {
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		color: var(--color-content-alt);
		background-color: var(--color-surface-secondary);
		border-bottom: 1px solid var(--color-border);
	}

	.table td {
		border-bottom: 1px solid var(--color-border);
	}

	.table tr:last-child td {
		border-bottom: none;
	}

	.table tr:hover td {
		background-color: var(--color-surface-secondary);
	}

	.collateral-cell {
		display: flex;
		align-items: center;
		gap: var(--space-12);
	}

	.collateral-info {
		display: flex;
		flex-direction: column;
	}

	.collateral-name {
		font-weight: var(--weight-medium);
	}

	.collateral-symbol {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.pool-name {
		font-weight: var(--weight-medium);
	}

	.apr {
		font-weight: var(--weight-semibold);
		color: var(--color-positive);
	}

	/* Matches Button's small secondary look, for links that leave the app */
	.row-link {
		display: inline-flex;
		align-items: center;
		height: 32px;
		padding: var(--space-4) var(--space-12);
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		color: var(--color-content);
		background-color: var(--color-surface-secondary);
		border-radius: var(--radius-md);
		text-decoration: none;
		white-space: nowrap;
	}

	.row-link:hover {
		background-color: var(--color-surface-tertiary);
	}

	.airdrop-vaults {
		display: flex;
		flex-direction: column;
		margin: 0;
		padding: 0;
		list-style: none;
		background-color: var(--color-surface-secondary);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.airdrop-vault {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-16);
		padding: var(--space-8) var(--space-16);
	}

	.airdrop-vault + .airdrop-vault {
		border-top: 1px solid var(--color-border);
	}

	.airdrop-vault-name {
		display: flex;
		align-items: center;
		gap: var(--space-8);
		min-width: 0;
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
	}

	.airdrop-vault-name img {
		flex-shrink: 0;
	}

	.yield-table abbr {
		text-decoration: none;
	}

	.more-link {
		align-self: flex-start;
		font-size: var(--text-sm);
		color: var(--color-primary);
		text-decoration: none;
	}

	.more-link:hover {
		text-decoration: underline;
	}

	@media (max-width: 768px) {
		.table-container {
			overflow-x: auto;
		}

		.table {
			min-width: 600px;
		}
	}
</style>
