<script lang="ts">
	import TokenIcon from '../ui/TokenIcon.svelte';
	import RiskBadge from './RiskBadge.svelte';
	import Amount from './Amount.svelte';
	import type { Theme } from '../ui/theme.js';

	interface Props {
		type: 'borrow' | 'earn' | 'stake' | 'sbold';
		collateralSymbol?: string;
		collateralAmount?: number;
		debtAmount?: number;
		/** The BOLD deposited (earn) */
		depositAmount?: bigint;
		/** The collateral gained (earn) */
		earnedAmount?: bigint;
		/** What the earned amount is paid in, where that is not the pool's own symbol (WETH on the ETH branch) */
		earnedSymbol?: string;
		/** null when unknown (no price) */
		ltv?: number | null;
		/** null when unknown (no price) */
		riskLevel?: 'low' | 'medium' | 'high' | 'critical' | null;
		interestRate?: number;
		/** null when unknown (no stats) */
		apr?: number | null;
		/** Staked LQTY (stake) */
		staked?: bigint;
		/** Percent of all staked voting power; null when unknown (stake) */
		votingPowerShare?: number | null;
		/** Claimable staking rewards; null when unknown (stake) */
		rewards?: { lusd: bigint; eth: bigint } | null;
		/** The deposit's BOLD value (sbold) */
		boldValue?: bigint;
		/** sBOLD shares held (sbold) */
		shares?: bigint;
		/** A status shown beside the type, such as a redemption */
		tag?: string | null;
		href?: string;
		/** The link leaves the app, so it opens in a new tab */
		external?: boolean;
	}

	let {
		type,
		collateralSymbol = 'ETH',
		collateralAmount = 0,
		debtAmount = 0,
		depositAmount = 0n,
		earnedAmount = 0n,
		earnedSymbol,
		// Unknown until a page says: a default of 0% LTV, "low" risk or 0% APR
		// would read as a position known to be safe
		ltv = null,
		riskLevel = null,
		interestRate = 0,
		apr = null,
		staked = 0n,
		votingPowerShare = null,
		rewards = null,
		boldValue = 0n,
		shares = 0n,
		tag = null,
		href = undefined,
		external = false
	}: Props = $props();

	// A position wears its operation's theme wherever it is listed
	const THEMES = {
		borrow: 'borrow',
		earn: 'earn',
		stake: 'stake',
		sbold: 'earn'
	} as const satisfies Record<Props['type'], Theme>;

	const TYPE_LABELS = {
		borrow: 'Borrow Position',
		earn: 'Earn Position',
		stake: 'LQTY Stake',
		sbold: 'sBOLD Deposit'
	} as const;
</script>

<!-- Render as a link only when an href is supplied; otherwise a static card
	 (a bare href="#" would scroll to top on click). -->
<svelte:element
	this={href ? 'a' : 'div'}
	class="position-card"
	data-theme={THEMES[type]}
	{href}
	target={href && external ? '_blank' : undefined}
	rel={href && external ? 'noopener noreferrer' : undefined}
>
	<div class="header">
		<div class="badges">
			<div class="type-badge">{TYPE_LABELS[type]}</div>
			{#if tag}
				<span class="tag">{tag}</span>
			{/if}
		</div>
		{#if type === 'borrow' && riskLevel}
			<RiskBadge level={riskLevel} kind="liquidation" brief />
		{/if}
		{#if href && external}
			<span class="external">Explorer ↗</span>
		{/if}
	</div>

	<div class="content">
		{#if type === 'borrow'}
			<div class="collateral">
				<TokenIcon symbol={collateralSymbol} size="lg" />
				<div class="values">
					<span class="label">Collateral</span>
					<span class="value">
						<Amount value={collateralAmount} decimals={4} />
						{collateralSymbol}
					</span>
				</div>
			</div>
			<div class="stats">
				<div class="stat">
					<span class="stat-label">Debt</span>
					<span class="stat-value"><Amount value={debtAmount} decimals={2} /> BOLD</span>
				</div>
				<div class="stat">
					<span class="stat-label">LTV</span>
					<span class="stat-value">
						{#if ltv !== null}
							<Amount value={ltv} decimals={1} suffix="%" />
						{:else}
							—
						{/if}
					</span>
				</div>
				<div class="stat">
					<span class="stat-label">Interest</span>
					<span class="stat-value"><Amount value={interestRate} decimals={2} suffix="%" /></span>
				</div>
			</div>
		{:else if type === 'earn'}
			<div class="collateral">
				<TokenIcon symbol={collateralSymbol} size="lg" />
				<div class="values">
					<span class="label">Deposited</span>
					<span class="value">
						<Amount value={depositAmount} decimals={2} rounding="down" /> BOLD
					</span>
				</div>
			</div>
			<div class="stats">
				<div class="stat">
					<span class="stat-label">Pool</span>
					<span class="stat-value">{collateralSymbol}</span>
				</div>
				<div class="stat">
					<span class="stat-label">Earned</span>
					<span class="stat-value">
						<Amount value={earnedAmount} decimals={4} />
						{earnedSymbol ?? collateralSymbol}
					</span>
				</div>
				<div class="stat">
					<span class="stat-label">APR</span>
					<span class="stat-value">
						{#if apr === null}—{:else}<Amount value={apr} decimals={2} suffix="%" />{/if}
					</span>
				</div>
			</div>
		{:else if type === 'stake'}
			<div class="collateral">
				<TokenIcon symbol="LQTY" size="lg" />
				<div class="values">
					<span class="label">Staked</span>
					<span class="value"><Amount value={staked} decimals={2} rounding="down" /> LQTY</span>
				</div>
			</div>
			<div class="stats">
				<div class="stat">
					<span class="stat-label">Voting power</span>
					<span class="stat-value">
						{#if votingPowerShare === null}—{:else}<Amount
								value={votingPowerShare}
								decimals={2}
								suffix="%"
							/>{/if}
					</span>
				</div>
				<div class="stat">
					<span class="stat-label">Rewards</span>
					<span class="stat-value">
						{#if rewards === null}—{:else}<Amount value={rewards.lusd} decimals={2} /> LUSD ·
							<Amount value={rewards.eth} decimals={4} /> ETH{/if}
					</span>
				</div>
			</div>
		{:else}
			<div class="collateral">
				<TokenIcon symbol="BOLD" size="lg" />
				<div class="values">
					<span class="label">Deposited</span>
					<span class="value"><Amount value={boldValue} decimals={2} /> BOLD</span>
				</div>
			</div>
			<div class="stats">
				<div class="stat">
					<span class="stat-label">Shares</span>
					<span class="stat-value">
						<Amount value={shares} decimals={2} rounding="down" /> sBOLD
					</span>
				</div>
			</div>
		{/if}
	</div>
</svelte:element>

<style>
	.position-card {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
		padding: var(--space-24);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-xl);
		text-decoration: none;
		/* The card names a theme: its text is that theme's, not the page's */
		color: var(--color-content);
		transition:
			border-color var(--transition-fast),
			box-shadow var(--transition-fast);
	}

	.position-card:hover {
		border-color: var(--color-accent-line);
		box-shadow: var(--shadow-md);
	}

	.header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-8);
	}

	.badges {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-8);
	}

	.tag {
		font-size: var(--text-xs);
		font-weight: var(--weight-medium);
		padding: var(--space-4) var(--space-8);
		border-radius: var(--radius-full);
		color: var(--color-warning-text);
		background-color: var(--color-warning-bg);
	}

	.external {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
		white-space: nowrap;
	}

	.type-badge {
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		padding: var(--space-4) var(--space-12);
		border-radius: var(--radius-full);
		/* The operation's colour (the card names its theme): a status colour
		   here would say something about the position it doesn't */
		color: var(--color-accent-content);
		background-color: var(--color-accent);
	}

	.content {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
	}

	.collateral {
		display: flex;
		align-items: center;
		gap: var(--space-16);
	}

	.values {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.value {
		font-size: var(--text-xl);
		font-weight: var(--weight-semibold);
	}

	.stats {
		display: flex;
		gap: var(--space-24);
		padding-top: var(--space-16);
		border-top: 1px solid var(--color-border);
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

	.stat-value {
		font-size: var(--text-base);
		font-weight: var(--weight-medium);
	}
</style>
