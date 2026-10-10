<script lang="ts">
	import { Screen } from '#lib/components/layout/index.js';
	import { TokenAmount } from '#lib/components/display/index.js';
	import { Button, TokenIcon, Alert } from '#lib/components/ui/index.js';
	import { wallet } from '#lib/stores/index.js';
	import {
		txContext,
		getClaimCollateralSurplusFlowDefinition,
		getCollateralSurplus,
		describeFlowStartError,
		type ClaimCollateralSurplusRequest
	} from '#lib/transactions/index.js';
	import { wagmiConfig, getProtocolContract, getBranchContract } from '#lib/web3/index.js';
	import { getBalance, readContracts } from '@wagmi/core';
	import { getAllTroveExplorerLinks } from '#lib/utils/explorer.js';
	import type { BranchId } from '#lib/types/index.js';

	// Real token balances from the chain
	// A balance is null when its read failed; it shows as "—", not 0
	let balances = $state<{ symbol: string; name: string; balance: number | null }[]>([]);
	let loadingBalances = $state(false);

	async function loadBalances(isCancelled: () => boolean = () => false) {
		const account = wallet.address;
		if (!account) {
			if (!isCancelled()) balances = [];
			return;
		}

		loadingBalances = true;
		try {
			const [native, erc20s] = await Promise.all([
				getBalance(wagmiConfig, { address: account }),
				readContracts(wagmiConfig, {
					allowFailure: true,
					contracts: [
						{
							...getBranchContract(1, 'CollToken'),
							functionName: 'balanceOf',
							args: [account]
						},
						{
							...getBranchContract(2, 'CollToken'),
							functionName: 'balanceOf',
							args: [account]
						},
						{
							...getProtocolContract('BoldToken'),
							functionName: 'balanceOf',
							args: [account]
						},
						{
							...getProtocolContract('LqtyToken'),
							functionName: 'balanceOf',
							args: [account]
						}
					]
				})
			]);

			if (isCancelled()) return;

			const toNumber = (read: (typeof erc20s)[number]) =>
				read.status === 'success' ? Number(read.result) / 1e18 : null;

			balances = [
				{ symbol: 'ETH', name: 'Ethereum', balance: Number(native.value) / 1e18 },
				{ symbol: 'wstETH', name: 'Lido Staked ETH', balance: toNumber(erc20s[0]) },
				{ symbol: 'rETH', name: 'Rocket Pool ETH', balance: toNumber(erc20s[1]) },
				{ symbol: 'BOLD', name: 'BOLD Stablecoin', balance: toNumber(erc20s[2]) },
				{ symbol: 'LQTY', name: 'LQTY Token', balance: toNumber(erc20s[3]) }
			];
		} catch (error) {
			console.error('Failed to load token balances:', error);
			if (!isCancelled()) balances = [];
		} finally {
			if (!isCancelled()) loadingBalances = false;
		}
	}

	// Collateral surplus state
	const BRANCHES = [
		{ id: 0 as BranchId, symbol: 'ETH', name: 'Ethereum' },
		{ id: 1 as BranchId, symbol: 'WSTETH', name: 'Lido Staked ETH' },
		{ id: 2 as BranchId, symbol: 'RETH', name: 'Rocket Pool ETH' }
	];

	let surplusBalances = $state<{ branchId: BranchId; symbol: string; amount: bigint }[]>([]);
	let loadingSurplus = $state(false);
	// A failed read hid the section, so collateral the user could claim
	// simply wasn't there
	let surplusLoadFailed = $state(false);
	let isSubmitting = $state(false);
	// startFlow rejects before the tx modal exists when step building fails,
	// so a preparation failure has nowhere else to be shown
	let claimStartError = $state<string | null>(null);

	const hasSurplus = $derived(surplusBalances.some((s) => s.amount > 0n));

	async function loadSurplusBalances(isCancelled: () => boolean = () => false) {
		const account = wallet.address;
		if (!account) {
			if (!isCancelled()) surplusBalances = [];
			return;
		}

		loadingSurplus = true;
		surplusLoadFailed = false;
		try {
			const results = await Promise.all(
				BRANCHES.map(async (branch) => {
					const amount = await getCollateralSurplus(branch.id, account);
					return { branchId: branch.id, symbol: branch.symbol, amount };
				})
			);
			if (isCancelled()) return;
			surplusBalances = results.filter((r) => r.amount > 0n);
		} catch (error) {
			console.error('Failed to load surplus balances:', error);
			if (!isCancelled()) {
				surplusBalances = [];
				surplusLoadFailed = true;
			}
		} finally {
			if (!isCancelled()) loadingSurplus = false;
		}
	}

	async function handleClaimSurplus(branchId: BranchId) {
		if (!wallet.address) return;

		const account = wallet.address;
		isSubmitting = true;
		claimStartError = null;
		try {
			const request: ClaimCollateralSurplusRequest = {
				flowId: 'claimCollateralSurplus',
				account,
				branchId
			};
			const flowDef = getClaimCollateralSurplusFlowDefinition(request);
			await txContext.startFlow(request, flowDef, {
				// Discard the reload if the account switches while it is in
				// flight
				onSuccess: () => loadSurplusBalances(() => wallet.address !== account)
			});
		} catch (error) {
			console.error('Failed to claim surplus:', error);
			claimStartError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}

	// Load surplus and balances for the connected wallet. A cancellation token
	// discards an in-flight load if the account switches or disconnects before
	// it resolves, so a stale response can't display another wallet's holdings.
	$effect(() => {
		if (!(wallet.isConnected && wallet.address)) {
			balances = [];
			surplusBalances = [];
			loadingBalances = false;
			loadingSurplus = false;
			surplusLoadFailed = false;
			claimStartError = null;
			return;
		}
		claimStartError = null;
		let cancelled = false;
		const isCancelled = () => cancelled;
		loadSurplusBalances(isCancelled);
		loadBalances(isCancelled);
		return () => {
			cancelled = true;
		};
	});
</script>

<Screen title="Account" subtitle="Manage your wallet and balances">
	<div class="account-container">
		<!-- Wallet Info -->
		<div class="wallet-card">
			<div class="wallet-header">
				<span class="wallet-label">Connected Wallet</span>
				{#if wallet.isConnected}
					<Button variant="tertiary" size="sm" onclick={() => wallet.disconnectWallet()}>
						Disconnect
					</Button>
				{/if}
			</div>
			{#if wallet.isConnected && wallet.address}
				<div class="wallet-address">{wallet.shortAddress}</div>
				<div class="trove-explorer-links">
					<span class="explorer-hint">Find your loans on:</span>
					{#each getAllTroveExplorerLinks(wallet.address) as link (link.url)}
						<a href={link.url} target="_blank" rel="noopener noreferrer">{link.name} ↗</a>
					{/each}
				</div>
			{:else}
				<Button variant="primary" onclick={() => wallet.connect()}>Connect Wallet</Button>
			{/if}
		</div>

		<!-- Collateral Surplus Section -->
		{#if wallet.isConnected && (hasSurplus || loadingSurplus || surplusLoadFailed)}
			<div class="surplus-section">
				<h2 class="section-title">Claimable Collateral</h2>
				{#if surplusLoadFailed}
					<Alert variant="error" title="Couldn't load claimable collateral">
						<Button variant="secondary" size="sm" onclick={() => loadSurplusBalances()}
							>Retry</Button
						>
					</Alert>
				{:else}
					<Alert variant="info" title="Liquidation Surplus">
						You have collateral remaining from liquidated positions that can be claimed.
					</Alert>
				{/if}
				{#if claimStartError}
					<Alert variant="error" title="Transaction not started">{claimStartError}</Alert>
				{/if}
				{#if loadingSurplus}
					<div class="loading">Loading surplus balances...</div>
				{:else}
					<div class="surplus-list">
						{#each surplusBalances as surplus (surplus.branchId)}
							<div class="surplus-item">
								<div class="token-info">
									<TokenIcon symbol={surplus.symbol} size="md" />
									<div class="token-names">
										<span class="token-name">{surplus.symbol}</span>
										<span class="token-symbol">Surplus</span>
									</div>
								</div>
								<div class="surplus-actions">
									<TokenAmount
										value={Number(surplus.amount) / 1e18}
										symbol={surplus.symbol}
										showIcon={false}
									/>
									<Button
										variant="primary"
										size="sm"
										onclick={() => handleClaimSurplus(surplus.branchId)}
										disabled={isSubmitting}
									>
										{isSubmitting ? 'Claiming...' : 'Claim'}
									</Button>
								</div>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		{/if}

		<!-- Balances -->
		<div class="balances-section">
			<h2 class="section-title">Token Balances</h2>
			{#if !wallet.isConnected}
				<p class="balances-empty">Connect your wallet to view balances.</p>
			{:else if loadingBalances}
				<p class="balances-empty">Loading balances…</p>
			{/if}
			<div class="balances-list">
				{#each balances as token (token.symbol)}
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
	</div>
</Screen>

<style>
	.account-container {
		display: flex;
		flex-direction: column;
		gap: var(--space-32);
		max-width: 480px;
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
	.surplus-section {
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
