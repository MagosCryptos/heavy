<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Screen } from '#lib/components/layout/index.js';
	import { PositionCard, Amount, StatCard } from '#lib/components/display/index.js';
	import { Button, TokenIcon, LoadingSpinner } from '#lib/components/ui/index.js';
	import { RedemptionShieldedBanner } from '#lib/components/banners/index.js';
	import {
		wallet,
		positions,
		prices,
		pools,
		troves,
		protocolStats,
		liquityStats
	} from '#lib/stores/index.js';
	import type { CollateralSymbol } from '#lib/types/index.js';

	// Fetch protocol stats on page load
	$effect(() => {
		protocolStats.fetchStats();
		liquityStats.fetchStats();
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

	// Map troves to borrow position cards
	const borrowPositionCards = $derived(
		troves.activeTroves.map((t) => ({
			type: 'borrow' as const,
			collateralSymbol: t.collateralSymbol,
			collateralAmount: Number(t.deposit) / 1e18,
			debtAmount: Number(t.debt) / 1e18,
			interestRate: t.interestRatePercent,
			ltv: t.collateralRatio ? (100 / t.collateralRatio) * 100 : undefined,
			riskLevel: t.collateralRatio
				? t.collateralRatio > 200
					? ('low' as const)
					: t.collateralRatio > 150
						? ('medium' as const)
						: ('high' as const)
				: ('medium' as const),
			href: resolve('loan/colldebt/') + `?coll=${t.collateralIndex}&trove=${t.troveId}`
		}))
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
				apr: liquityStats.getSpApy(p.symbol as CollateralSymbol) ?? 0,
				href: resolve('/earn/[pool]', { pool: p.symbol.toLowerCase() })
			}))
	);

	// Combined loading state
	const isLoadingPositions = $derived(positions.earnLoading || troves.loading);

	// Check if user has any positions
	const hasPositions = $derived(borrowPositionCards.length > 0 || earnPositionCards.length > 0);

	// Average branch interest rate from the stats API (accrual over debt)
	function formatAvgRate(symbol: CollateralSymbol): string {
		const branchStats = liquityStats.stats?.branch[symbol];
		if (!branchStats?.interestAccrual1y || !branchStats.debtPending) return '—';
		const debt = Number(branchStats.debtPending);
		if (debt <= 0) return '—';
		return `${((Number(branchStats.interestAccrual1y) / debt) * 100).toFixed(1)}% avg`;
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

	// Format pool TVL
	function formatTvl(value: bigint | undefined): string {
		if (value === undefined || value === 0n) return '-';
		const num = Number(value) / 1e18;
		if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
		if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
		return num.toFixed(0);
	}

	// Earn pools with real TVL and APRs
	const earnPoolsData = $derived([
		{
			symbol: 'ETH',
			name: 'ETH Stability Pool',
			apr: liquityStats.getSpApy('ETH') ?? 0,
			aprWeekly: liquityStats.getSpApy7d('ETH') ?? 0,
			poolSize: formatTvl(pools.getPool('ETH')?.totalDeposits)
		},
		{
			symbol: 'WSTETH',
			name: 'wstETH Stability Pool',
			apr: liquityStats.getSpApy('WSTETH') ?? 0,
			aprWeekly: liquityStats.getSpApy7d('WSTETH') ?? 0,
			poolSize: formatTvl(pools.getPool('WSTETH')?.totalDeposits)
		},
		{
			symbol: 'RETH',
			name: 'rETH Stability Pool',
			apr: liquityStats.getSpApy('RETH') ?? 0,
			aprWeekly: liquityStats.getSpApy7d('RETH') ?? 0,
			poolSize: formatTvl(pools.getPool('RETH')?.totalDeposits)
		}
	]);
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
		{:else if hasPositions}
			<div class="positions-grid">
				{#each borrowPositionCards as position (position.href)}
					<PositionCard {...position} />
				{/each}
				{#each earnPositionCards as position (position.href)}
					<PositionCard {...position} />
				{/each}
			</div>
		{:else}
			<div class="empty-state">
				<p>You don't have any positions yet.</p>
				<Button variant="primary" onclick={() => goto(resolve('borrow/eth/'))}>
					Open a Position
				</Button>
			</div>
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
							<td class="apr"><Amount value={pool.apr} decimals={1} suffix="%" /></td>
							<td><Amount value={pool.aprWeekly} decimals={1} suffix="%" /></td>
							<td>
								{#if pools.loading}
									<LoadingSpinner size="sm" />
								{:else}
									${pool.poolSize}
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
				</tbody>
			</table>
		</div>
	</section>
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

	@media (max-width: 768px) {
		.table-container {
			overflow-x: auto;
		}

		.table {
			min-width: 600px;
		}
	}
</style>
