<script lang="ts">
	import { resolve } from '$app/paths';
	import { Screen, ConnectWalletButton } from '#lib/components/layout/index.js';
	import { AmountInput } from '#lib/components/forms/index.js';
	import { Amount, StalePriceNote } from '#lib/components/display/index.js';
	import { Button, Alert, Tabs, tabPanel } from '#lib/components/ui/index.js';
	import { TroveSelectionTable } from '#lib/components/redemption/index.js';
	import { wallet, prices, shutdown } from '#lib/state/index.js';
	import { getFlowContext } from '#lib/state/transactions/index.js';
	import { Web3FlowSubmit } from '#lib/web3state/index.js';
	import { UrgentRedemption } from '#lib/state/redeem/urgentRedemption.svelte.js';
	import { isWethBranch } from '#lib/state/deployment/deployment.js';

	const flowContext = getFlowContext();

	// Display names per collateral symbol
	const DISPLAY_SYMBOLS: Record<string, string> = {
		ETH: 'ETH',
		WSTETH: 'wstETH',
		RETH: 'rETH'
	};

	// --- Branch selection across shutdown branches
	let selectedBranchId = $state<number | null>(null);
	const activeBranch = $derived(
		shutdown.branchesInShutdown.find((b) => b.branchId === selectedBranchId) ??
			shutdown.branchesInShutdown[0] ??
			null
	);
	const activeTab = $derived(String(activeBranch?.branchId ?? ''));
	const panelId = $props.id();
	const branchTabs = $derived(
		shutdown.branchesInShutdown.map((b) => ({
			id: String(b.branchId),
			label: DISPLAY_SYMBOLS[b.symbol] ?? b.symbol
		}))
	);
	const displaySymbol = $derived(
		activeBranch ? (DISPLAY_SYMBOLS[activeBranch.symbol] ?? activeBranch.symbol) : ''
	);
	// The ETH branch's collateral token is WETH, and urgent redemption sends
	// it as-is, so the payout is WETH rather than native ETH
	const payoutSymbol = $derived(
		activeBranch && isWethBranch(activeBranch.branchId) ? 'WETH' : displaySymbol
	);

	function handleBranchChange(tabId: string) {
		selectedBranchId = Number(tabId);
		// Branch switch resets any manual selection
		urgent.exitManual();
	}

	// --- Form state
	const urgent = new UrgentRedemption(() => activeBranch);
	const submit = new Web3FlowSubmit();

	// The branch then pays out at the protocol's fallback price for good, and
	// nothing here says what the collateral trades at
	const oracleFailed = $derived(activeBranch !== null && prices.oracleFailed(activeBranch.symbol));

	const picked = $derived(urgent.selection.selectedTroves.length);

	async function handleRedeem() {
		const account = wallet.address;
		const request = account ? urgent.request(account) : null;
		if (!request) return;

		await submit.run('urgent redemption', () =>
			flowContext.start(request, {
				onSuccess: () => urgent.reset()
			})
		);
	}
</script>

<Screen
	theme="main"
	width="column"
	title="Shutdown Redemption"
	subtitle="Redeem BOLD against troves on a shutdown branch — 2% collateral bonus, no fee"
>
	<div class="urgent-container">
		{#if shutdown.branchesInShutdown.length === 0}
			{#if shutdown.loading}
				<span class="hint">Checking branch status…</span>
			{:else}
				<Alert variant="info" title="No Branches in Shutdown Mode">
					Shutdown redemptions are only available while a collateral branch is shut down. All
					branches are currently active — use <a href={resolve('redeem/')}>standard redemptions</a> instead.
				</Alert>
			{/if}
		{:else}
			{#if branchTabs.length > 1}
				<Tabs tabs={branchTabs} active={activeTab} onchange={handleBranchChange} {panelId} />
			{/if}

			<div class="branch-panel" {...branchTabs.length > 1 ? tabPanel(panelId, activeTab) : {}}>
				{#if oracleFailed && urgent.price > 0n}
					<Alert variant="warning" title="Compare with the market first">
						The {displaySymbol} oracle has failed, so this branch pays out at the protocol's fallback
						price of <Amount value={urgent.price} prefix="$" decimals={2} /> and not at the market's.
						If
						{displaySymbol} trades more than 2% below that, the {payoutSymbol} you receive is worth less
						than the BOLD you redeem.
					</Alert>
				{/if}

				<AmountInput
					bind:value={urgent.input.text}
					symbol="BOLD"
					label="Redeem Amount"
					maxValue={urgent.input.max}
					error={urgent.input.error(urgent.selection.actualBoldToRedeem)}
				/>

				{#if urgent.trovesState === 'error' && urgent.troves.length === 0}
					<Alert variant="warning" title="Troves Unavailable">
						The redeemable troves of this branch could not be fetched. Redemptions are disabled
						until the list is available.
					</Alert>
				{:else if urgent.trovesState === 'loading'}
					<span class="hint">Loading redeemable troves…</span>
				{:else if urgent.troves.length === 0}
					<Alert variant="info" title="Nothing to Redeem">
						No troves with outstanding debt were found on the {displaySymbol} branch.
					</Alert>
				{/if}

				{#if urgent.price === 0n && activeBranch !== null && urgent.troves.length > 0}
					<!-- Without a price every trove absorbs nothing, which read as
					     "only 0 BOLD can be redeemed" and $0.00 received -->
					{#if prices.loading}
						<span class="hint">Loading the {displaySymbol} price…</span>
					{:else}
						<Alert variant="warning" title="Price Unavailable">
							The {displaySymbol} price could not be loaded, so the redemption can't be quoted. Redemptions
							are disabled until it loads.
						</Alert>
					{/if}
				{:else if urgent.selection.isAmountCapped && urgent.troves.length > 0}
					{#if picked === 0}
						<Alert variant="info" title="No Troves Picked">
							Pick the troves to redeem against below, or untick “Select troves manually” to have
							the best ones taken.
						</Alert>
					{:else}
						<Alert variant="info" title="Amount Capped">
							{#if picked < urgent.troves.length}
								The {picked === 1 ? 'trove you picked takes' : `${picked} troves you picked take`} only
								<Amount value={urgent.selection.actualBoldToRedeem} decimals={2} rounding="down" /> BOLD.
								Pick more to redeem more.
							{:else}
								This branch has only
								<Amount value={urgent.selection.actualBoldToRedeem} decimals={2} rounding="down" /> BOLD
								left to redeem. The rest of the amount stays in your wallet.
							{/if}
						</Alert>
					{/if}
				{/if}

				{#if urgent.input.amount > 0n && urgent.selection.selectedTroves.length > 0 && urgent.price > 0n}
					<div class="summary">
						<h3 class="summary-title">Redemption Summary</h3>

						<div class="summary-row">
							<span class="summary-label">BOLD redeemed</span>
							<span class="summary-value">
								<Amount value={urgent.selection.actualBoldToRedeem} decimals={2} /> BOLD
							</span>
						</div>

						<div class="summary-row">
							<span class="summary-label">You will receive</span>
							<span class="summary-value">
								<Amount value={urgent.output.collateral} decimals={6} rounding="down" />
								{payoutSymbol}
								{#if activeBranch && !oracleFailed}
									<span class="summary-usd">
										<Amount
											value={(urgent.output.collateral * urgent.price) / 10n ** 18n}
											prefix="$"
											decimals={2}
										/>
									</span>
									<StalePriceNote symbol={activeBranch.symbol} />
								{/if}
							</span>
						</div>

						<div class="summary-row">
							<span class="summary-label">
								{oracleFailed ? 'Included 2% over the fallback price' : 'Included 2% bonus'}
							</span>
							<span class="summary-value">
								<Amount value={urgent.output.bonus} decimals={6} rounding="down" />
								{payoutSymbol}
							</span>
						</div>

						<div class="summary-row">
							<span class="summary-label">
								Minimum received ({urgent.slippage.percent}% slippage)
							</span>
							<span class="summary-value">
								<Amount value={urgent.minCollateral} decimals={6} rounding="down" />
								{payoutSymbol}
							</span>
						</div>

						<div class="summary-row">
							<span class="summary-label">Troves redeemed against</span>
							<span class="summary-value">
								{urgent.output.trovesDrawnOn}
								{#if urgent.output.trovesDrawnOn < picked}of the {picked} picked{/if}
							</span>
						</div>

						{#if payoutSymbol === 'WETH'}
							<span class="summary-note">
								WETH is wrapped ether: an ERC-20 token worth the same as ETH.
							</span>
						{/if}
					</div>
				{/if}

				<div class="settings-row">
					<label class="setting">
						<span class="setting-label">Max slippage</span>
						<span class="setting-control">
							<input
								type="number"
								min={urgent.slippageRange.min}
								max={urgent.slippageRange.max}
								step="0.1"
								bind:value={urgent.slippagePercent}
							/>
							<span class="setting-unit">%</span>
						</span>
					</label>

					<label class="setting">
						<span class="setting-label">Select troves manually</span>
						<input
							type="checkbox"
							checked={urgent.manual}
							onchange={() => (urgent.manual ? urgent.exitManual() : urgent.enterManual())}
						/>
					</label>
				</div>

				{#if urgent.manual}
					<TroveSelectionTable
						troves={urgent.sortedTroves}
						symbol={displaySymbol}
						selected={urgent.selected}
					/>
				{/if}

				{#if submit.error}
					<Alert variant="error" title="Redemption Not Started">
						{submit.error}
					</Alert>
				{/if}

				{#if !wallet.isConnected}
					<ConnectWalletButton />
				{:else}
					<Button
						variant="primary"
						size="lg"
						disabled={!urgent.isValid || submit.isSubmitting}
						onclick={handleRedeem}
					>
						{submit.isSubmitting ? 'Processing...' : 'Redeem BOLD'}
					</Button>
				{/if}
			</div>
		{/if}
	</div>
</Screen>

<style>
	.urgent-container {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
	}

	.branch-panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
	}

	.hint {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.summary {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
		padding: var(--space-24);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.summary-title {
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
		margin: 0;
	}

	.summary-row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: var(--space-12);
	}

	.summary-label {
		color: var(--color-content-alt);
	}

	.summary-value {
		font-weight: var(--weight-medium);
	}

	.summary-usd {
		margin-left: var(--space-8);
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.summary-note {
		font-size: var(--text-xs);
		color: var(--color-content-alt);
	}

	.settings-row {
		display: flex;
		gap: var(--space-24);
		flex-wrap: wrap;
	}

	.setting {
		display: flex;
		align-items: center;
		gap: var(--space-12);
	}

	.setting-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.setting-control {
		display: flex;
		align-items: center;
		gap: var(--space-4);
	}

	.setting-control input[type='number'] {
		width: 72px;
		padding: var(--space-4) var(--space-8);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		background-color: var(--color-surface);
		color: var(--color-content);
		font-size: var(--text-sm);
	}

	.setting-unit {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}
</style>
