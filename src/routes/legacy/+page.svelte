<script lang="ts">
	import { Screen, ConnectWalletButton } from '#lib/components/layout/index.js';
	import { TokenAmount } from '#lib/components/display/index.js';
	import {
		Alert,
		Button,
		LoadingSpinner,
		RetryButton,
		TokenIcon
	} from '#lib/components/ui/index.js';
	import { wallet, legacy } from '#lib/state/index.js';
	import { isLegacyCheckEnabled } from '#lib/state/deployment/deployment.js';
	import { getFlowContext, type TxRequest } from '#lib/state/transactions/index.js';
	import { Web3FlowSubmit } from '#lib/web3state/index.js';
	import { LEGACY, type LegacyBranchId } from '../../config/legacy.js';
	import type { Address } from '#lib/types/index.js';

	const flowContext = getFlowContext();

	const enabled = isLegacyCheckEnabled();

	const positions = $derived(legacy.positions);
	const branchName = (branchId: number) => LEGACY.BRANCHES[branchId]!.name;
	// What a legacy pool pays its gains in: the ETH branch holds WETH, a token
	const gainSymbol = (branchId: number) =>
		branchName(branchId) === 'ETH' ? 'WETH' : branchName(branchId);
	const branchSymbol = (branchId: number) => LEGACY.BRANCHES[branchId]!.symbol;

	const intro = $derived(
		legacy.loading
			? 'Looking for your Liquity V2-Legacy positions…'
			: legacy.hasAny
				? "You have positions on Liquity V2-Legacy. They aren't part of Liquity V2. You can close the loans and withdraw the deposits and stakes from here."
				: positions
					? "You don't have any positions on Liquity V2-Legacy."
					: null
	);

	const UNSTAKE_BLOCKER =
		'Some of this stake votes on an initiative this app doesn\u2019t know, so it can\u2019t reset the votes to unstake it.';

	// The action whose flow is being prepared, and why the last one didn't
	// start, for the account it was started for
	const submit = new Web3FlowSubmit();
	let starting = $state<string | null>(null);
	let startedFor = $state<Address | null>(null);
	const startErrorMessage = $derived(
		submit.error && wallet.address && startedFor === wallet.address ? submit.error : null
	);

	async function start(key: string, request: TxRequest) {
		const account = request.account;
		starting = key;
		startedFor = account;
		await submit.run('legacy', () => flowContext.start(request));
		starting = null;
	}

	function closeLoan(trove: { branchId: LegacyBranchId; troveId: bigint }) {
		if (!wallet.address) return;
		const request = {
			recipeId: 'legacyCloseTrove' as const,
			account: wallet.address,
			branchId: trove.branchId,
			troveId: `0x${trove.troveId.toString(16)}`
		};
		start(`close:${trove.branchId}:${trove.troveId}`, request);
	}

	function withdrawDeposits() {
		if (!wallet.address || !positions) return;
		const request = {
			recipeId: 'legacyEarnWithdraw' as const,
			account: wallet.address,
			branchIds: positions.spDeposits.map((d) => d.branchId)
		};
		start('withdraw', request);
	}

	function unstake() {
		if (!wallet.address) return;
		const request = { recipeId: 'legacyUnstake' as const, account: wallet.address };
		start('unstake', request);
	}
</script>

<Screen
	theme="main"
	width="column"
	title="Legacy Positions"
	subtitle="Liquity V2-Legacy, the first V2 deployment"
>
	<div class="legacy-container">
		{#if !enabled}
			<p class="note">This deployment doesn't check for Liquity V2-Legacy positions.</p>
		{:else if !wallet.address}
			<div class="connect">
				<p class="note">Connect a wallet to check it for Liquity V2-Legacy positions.</p>
				<ConnectWalletButton size="md" />
			</div>
		{:else}
			{#if intro}
				<Alert variant="info">{intro}</Alert>
			{/if}

			{#if startErrorMessage}
				<Alert variant="error" title="Transaction not started">{startErrorMessage}</Alert>
			{/if}

			{#if legacy.error}
				<Alert variant="error" title="Couldn't read your legacy positions">
					<RetryButton retrying={legacy.reading} onclick={() => legacy.refresh()} />
				</Alert>
			{/if}

			{#if legacy.loading}
				<div class="loading"><LoadingSpinner label="Loading legacy positions..." /></div>
			{:else if positions}
				<section class="section">
					<h2 class="section-title">Loans</h2>
					{#if positions.troves.length === 0}
						<p class="note">No open loans.</p>
					{:else}
						<ul class="rows">
							{#each positions.troves as trove (`${trove.branchId}:${trove.troveId}`)}
								{const blocker = $derived(legacy.closeBlocker(trove))}
								{const warning = $derived(legacy.lastLoanWarning(trove))}
								<li class="row loan">
									<div class="row-main">
										<div class="token">
											<TokenIcon symbol={branchSymbol(trove.branchId)} size="md" />
											<span class="token-name">{branchName(trove.branchId)}</span>
											{#if trove.status === 4}
												<span class="tag">Redeemed below minimum</span>
											{/if}
										</div>
										<dl class="figures">
											<div>
												<dt>Collateral</dt>
												<dd>
													<TokenAmount
														value={trove.coll}
														symbol={branchName(trove.branchId)}
														showIcon={false}
													/>
												</dd>
											</div>
											<div>
												<dt>Debt</dt>
												<dd>
													<TokenAmount value={trove.debt} symbol="Legacy BOLD" showIcon={false} />
												</dd>
											</div>
										</dl>
									</div>
									{#if blocker}
										<p class="blocker">{blocker}</p>
									{/if}
									{#if warning}
										<p class="blocker">{warning}</p>
									{/if}
									<div class="row-actions">
										<Button
											variant="primary"
											size="sm"
											disabled={blocker !== null || starting !== null}
											onclick={() => closeLoan(trove)}
										>
											{starting === `close:${trove.branchId}:${trove.troveId}`
												? 'Preparing…'
												: 'Close loan'}
										</Button>
									</div>
								</li>
							{/each}
						</ul>
						<p class="note">
							Your legacy BOLD:
							<TokenAmount
								value={positions.boldBalance}
								rounding="down"
								symbol="Legacy BOLD"
								showIcon={false}
							/>
						</p>
					{/if}
				</section>

				<section class="section">
					<h2 class="section-title">Stability Pool deposits</h2>
					{#if positions.spDeposits.length === 0}
						<p class="note">No deposits.</p>
					{:else}
						<ul class="rows">
							{#each positions.spDeposits as deposit (deposit.branchId)}
								<li class="row">
									<div class="row-main">
										<div class="token">
											<TokenIcon symbol={branchSymbol(deposit.branchId)} size="md" />
											<span class="token-name">{branchName(deposit.branchId)} pool</span>
										</div>
										<dl class="figures">
											<div>
												<dt>Deposit</dt>
												<dd>
													<TokenAmount
														value={deposit.deposit}
														symbol="Legacy BOLD"
														showIcon={false}
													/>
												</dd>
											</div>
											<div>
												<dt>Gains</dt>
												<dd>
													<TokenAmount
														value={deposit.collGain}
														symbol={gainSymbol(deposit.branchId)}
														showIcon={false}
													/>
													<TokenAmount
														value={deposit.yieldGain}
														symbol="Legacy BOLD"
														showIcon={false}
													/>
												</dd>
											</div>
										</dl>
									</div>
								</li>
							{/each}
						</ul>
						<div class="section-actions">
							<Button
								variant="primary"
								size="sm"
								disabled={starting !== null}
								onclick={withdrawDeposits}
							>
								{starting === 'withdraw' ? 'Preparing…' : 'Withdraw all'}
							</Button>
						</div>
					{/if}
				</section>

				<section class="section">
					<h2 class="section-title">Staked LQTY</h2>
					{#if positions.stake.staked === 0n}
						<p class="note">No staked LQTY.</p>
					{:else}
						<ul class="rows">
							<li class="row">
								<div class="row-main">
									<div class="token">
										<TokenIcon symbol="LQTY" size="md" />
										<span class="token-name">Legacy governance</span>
									</div>
									<dl class="figures">
										<div>
											<dt>Staked</dt>
											<dd>
												<TokenAmount
													value={positions.stake.staked}
													symbol="LQTY"
													showIcon={false}
												/>
											</dd>
										</div>
									</dl>
								</div>
							</li>
						</ul>
						{#if !positions.stake.allocationsKnown}
							<p class="blocker">{UNSTAKE_BLOCKER}</p>
						{/if}
						<div class="section-actions">
							<Button
								variant="primary"
								size="sm"
								disabled={!positions.stake.allocationsKnown || starting !== null}
								onclick={unstake}
							>
								{starting === 'unstake' ? 'Preparing…' : 'Unstake all'}
							</Button>
						</div>
					{/if}
				</section>
			{/if}
		{/if}
	</div>
</Screen>

<style>
	.legacy-container {
		display: flex;
		flex-direction: column;
		gap: var(--space-32);
	}

	.connect {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-16);
	}

	.note {
		margin: 0;
		color: var(--color-content-alt);
	}

	.loading {
		display: flex;
		justify-content: center;
		padding: var(--space-24);
	}

	.section {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
	}

	.section-title {
		margin: 0;
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
	}

	.rows {
		display: flex;
		flex-direction: column;
		margin: 0;
		padding: 0;
		list-style: none;
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		overflow: hidden;
	}

	.row {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
		padding: var(--space-16);
		border-bottom: 1px solid var(--color-border);
	}

	.row:last-child {
		border-bottom: none;
	}

	.row-main {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-12);
	}

	.token {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-8);
	}

	.token-name {
		font-weight: var(--weight-medium);
	}

	.tag {
		padding: var(--space-4) var(--space-8);
		font-size: var(--text-xs);
		font-weight: var(--weight-medium);
		color: var(--color-warning-text);
		background-color: var(--color-warning-bg);
		border-radius: var(--radius-full);
	}

	.figures {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-24);
		margin: 0;
	}

	.figures div {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.figures dt {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.figures dd {
		display: flex;
		flex-direction: column;
		margin: 0;
		font-weight: var(--weight-medium);
	}

	.row-actions,
	.section-actions {
		display: flex;
		justify-content: flex-end;
	}

	.blocker {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}
</style>
