<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { Screen } from '#lib/components/layout/index.js';
	import { Amount } from '#lib/components/display/index.js';
	import { EarnPositionsError } from '#lib/components/earn/index.js';
	import { TokenIcon } from '#lib/components/ui/index.js';
	import {
		liquityStats,
		pools as poolsStore,
		positions,
		sbold,
		wallet
	} from '#lib/stores/index.js';
	import { isSboldEnabled, isYboldEnabled, yboldLink } from '#lib/models/facts/deployment.js';
	import type { CollateralSymbol } from '#lib/types/index.js';
	import { formatTvl } from '#lib/utils/format.js';

	// Pool configuration
	const poolConfigs = [
		{ symbol: 'ETH' as CollateralSymbol, name: 'ETH Stability Pool' },
		{ symbol: 'RETH' as CollateralSymbol, name: 'rETH Stability Pool' },
		{ symbol: 'WSTETH' as CollateralSymbol, name: 'wstETH Stability Pool' }
	];

	// Feature flags
	const showSbold = isSboldEnabled();
	const showYbold = isYboldEnabled();

	// Get APY for a pool (using 7-day average if available, otherwise current)
	function getApy(symbol: CollateralSymbol): number | null {
		const apy7d = liquityStats.getSpApy7d(symbol);
		if (apy7d !== null) return apy7d;
		return liquityStats.getSpApy(symbol);
	}

	// Get user deposit for a pool
	function getUserDeposit(symbol: CollateralSymbol): bigint {
		const position = positions.getEarnPosition(symbol);
		return position?.deposit ?? 0n;
	}

	// Get TVL for a pool
	function getTvl(symbol: CollateralSymbol): bigint | null {
		const branchStats = liquityStats.stats?.branch[symbol];
		return branchStats?.spDeposits ?? null;
	}

	// Reactive pools data
	const pools = $derived(
		poolConfigs.map((config) => ({
			...config,
			apr: getApy(config.symbol),
			tvl: formatTvl(getTvl(config.symbol)),
			yourDeposit: getUserDeposit(config.symbol)
		}))
	);

	// Loading state
	const isLoading = $derived(liquityStats.loading || poolsStore.loading);

	// yBOLD's figures and link, from the stats API
	const ybold = $derived(liquityStats.stats?.yBOLD ?? null);

	// Pool and vault stats don't depend on the wallet. The vault's used to
	// load only with one connected, and its TVL showed $0 until then.
	onMount(() => {
		liquityStats.fetchStats();
		poolsStore.fetchPoolStats();
		if (showSbold) sbold.fetchStats();
	});

	// The deposits do. Fetching on mount only kept the previous account's
	// deposits on screen after a switch, and showed none after a connect.
	$effect(() => {
		if (!wallet.address) return;
		positions.fetchEarnPositions();
		if (showSbold) sbold.fetchPosition();
	});

	// And change while the page is open: a liquidation against a pool takes
	// part of each deposit
	$effect(() => positions.watchEarnPositions());
</script>

<Screen title="Earn Rewards" subtitle="Deposit BOLD to earn liquidation rewards and yield">
	<EarnPositionsError />
	<div class="pools-grid">
		{#each pools as pool (pool.symbol)}
			<a href={resolve('/earn/[pool]', { pool: pool.symbol.toLowerCase() })} class="pool-card">
				<div class="pool-header">
					<TokenIcon symbol={pool.symbol} size="lg" />
					<div class="pool-info">
						<span class="pool-name">{pool.name}</span>
						<span class="pool-symbol">{pool.symbol}</span>
					</div>
				</div>
				<div class="pool-stats">
					<div class="stat">
						<span class="stat-label">APR (7d avg)</span>
						<span class="stat-value apr">
							{#if isLoading}
								<span class="loading">...</span>
							{:else if pool.apr !== null}
								<Amount value={pool.apr} decimals={1} suffix="%" />
							{:else}
								—
							{/if}
						</span>
					</div>
					<div class="stat">
						<span class="stat-label">TVL</span>
						<span class="stat-value">
							{#if isLoading}
								<span class="loading">...</span>
							{:else}
								{pool.tvl}
							{/if}
						</span>
					</div>
					<div class="stat">
						<span class="stat-label">Your Deposit</span>
						<span class="stat-value">
							{#if pool.yourDeposit > 0n}
								<Amount value={pool.yourDeposit} decimals={2} /> BOLD
							{:else}
								—
							{/if}
						</span>
					</div>
				</div>
				<!-- Styled like a button, but the card is the link: one focus stop per card -->
				<span class="card-action secondary">
					{pool.yourDeposit > 0n ? 'Manage' : 'Deposit'}
				</span>
			</a>
		{/each}

		<!-- SBOLD Vault (if enabled) -->
		{#if showSbold}
			<a href={resolve('earn/sbold/')} class="pool-card sbold">
				<div class="pool-header">
					<TokenIcon symbol="BOLD" size="lg" />
					<div class="pool-info">
						<span class="pool-name">sBOLD Vault</span>
						<span class="pool-symbol">Auto-compounding</span>
					</div>
					<span class="badge">K3 Capital</span>
				</div>
				<div class="pool-stats">
					<div class="stat">
						<span class="stat-label">APR (1d avg)</span>
						<span class="stat-value apr">
							{#if sbold.apr !== null}
								<Amount value={sbold.apr} decimals={1} suffix="%" />
							{:else if sbold.statsLoading}
								<span class="loading">...</span>
							{:else}
								—
							{/if}
						</span>
					</div>
					<div class="stat">
						<span class="stat-label">TVL</span>
						<span class="stat-value">
							{#if sbold.totalBold !== null}
								{formatTvl(sbold.totalBold)}
							{:else if sbold.statsLoading}
								<span class="loading">...</span>
							{:else}
								—
							{/if}
						</span>
					</div>
					<div class="stat">
						<span class="stat-label">Your Deposit</span>
						<span class="stat-value">
							{#if sbold.hasPosition}
								<Amount value={sbold.boldValue} decimals={2} /> BOLD
							{:else}
								—
							{/if}
						</span>
					</div>
				</div>
				{#if sbold.statsUnavailable}
					<span class="load-note">Couldn't load the vault's figures.</span>
				{/if}
				{#if sbold.positionUnavailable}
					<span class="load-note">Couldn't load your deposit.</span>
				{/if}
				<span class="card-action secondary">
					{sbold.hasPosition ? 'Manage' : 'Deposit'}
				</span>
			</a>
		{/if}

		<!-- YBOLD Info (if enabled) -->
		{#if showYbold}
			<a
				href={yboldLink(ybold?.link)}
				target="_blank"
				rel="noopener noreferrer"
				class="pool-card ybold"
			>
				<div class="pool-header">
					<TokenIcon symbol="BOLD" size="lg" />
					<div class="pool-info">
						<span class="pool-name">yBOLD Vault</span>
						<span class="pool-symbol">Yearn Finance</span>
					</div>
					<span class="badge external">External ↗</span>
				</div>
				<div class="pool-description">
					Earn yield on BOLD through Yearn's optimized vault strategies.
				</div>
				<div class="pool-stats">
					<div class="stat">
						<span class="stat-label">APR (7d)</span>
						<span class="stat-value apr">
							{#if ybold === null && liquityStats.loading}
								<span class="loading">...</span>
							{:else}
								<Amount value={ybold?.weeklyApr ?? null} units={16} decimals={1} suffix="%" />
							{/if}
						</span>
					</div>
					<div class="stat">
						<span class="stat-label">TVL</span>
						<span class="stat-value">
							{#if ybold === null && liquityStats.loading}
								<span class="loading">...</span>
							{:else}
								{formatTvl(ybold?.tvl)}
							{/if}
						</span>
					</div>
				</div>
				<span class="card-action tertiary">View on Yearn ↗</span>
			</a>
		{/if}
	</div>
</Screen>

<style>
	.pools-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(280px, 100%), 1fr));
		gap: var(--space-16);
	}

	.pool-card {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
		padding: var(--space-24);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-xl);
		text-decoration: none;
		color: inherit;
		transition: all var(--transition-fast);
	}

	.pool-card:hover {
		border-color: var(--color-primary);
		box-shadow: var(--shadow-md);
	}

	/* Matches Button's small secondary/tertiary look */
	.card-action {
		display: flex;
		align-items: center;
		justify-content: center;
		height: 32px;
		padding: var(--space-4) var(--space-12);
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		border-radius: var(--radius-md);
		white-space: nowrap;
	}

	.card-action.secondary {
		background-color: var(--color-surface-secondary);
		color: var(--color-content);
	}

	.card-action.tertiary {
		color: var(--color-primary);
	}

	.pool-header {
		display: flex;
		align-items: center;
		gap: var(--space-16);
	}

	.pool-info {
		display: flex;
		flex-direction: column;
	}

	.pool-name {
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
	}

	.pool-symbol {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.pool-stats {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
	}

	.stat {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}

	.stat-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.stat-value {
		font-weight: var(--weight-medium);
	}

	.stat-value.apr {
		color: var(--color-positive-text);
		font-weight: var(--weight-semibold);
	}

	.load-note {
		font-size: var(--text-sm);
		color: var(--color-negative-text);
	}

	.loading {
		color: var(--color-content-alt);
		animation: pulse 1.5s ease-in-out infinite;
	}

	@keyframes pulse {
		0%,
		100% {
			opacity: 0.5;
		}
		50% {
			opacity: 1;
		}
	}

	/* SBOLD/YBOLD badges */
	.badge {
		padding: var(--space-4) var(--space-8);
		background-color: var(--color-surface-secondary);
		border-radius: var(--radius-md);
		font-size: var(--text-xs);
		font-weight: var(--weight-medium);
		color: var(--color-content-alt);
	}

	.badge.external {
		background-color: var(--color-info-bg);
		color: var(--color-info-text);
	}

	/* YBOLD description */
	.pool-description {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
		line-height: 1.5;
	}

	/* Special card styling */
	.pool-card.sbold {
		border-color: var(--color-primary);
	}

	.pool-card.ybold {
		border-color: var(--color-info);
		background-color: var(--color-surface-secondary);
	}
</style>
