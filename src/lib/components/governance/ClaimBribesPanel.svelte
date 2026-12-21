<script lang="ts">
	import { untrack } from 'svelte';
	import { wallet } from '#lib/state/index.js';
	import type { ClaimableBribe } from '#lib/state/governance/bribeScan.js';
	import { valueOfWalletClaimableBribes } from '#lib/state/governance/walletClaimableBribes.svelte.js';
	import { Button, Alert, LoadingSpinner, RetryButton } from '#lib/components/ui/index.js';
	import { AddressLink, Amount, TokenAmount, TokenLabel } from '#lib/components/display/index.js';
	import { getFlowContext, type ClaimBribesRequest } from '#lib/state/transactions/index.js';
	import { Web3FlowSubmit } from '#lib/web3state/index.js';

	const flowContext = getFlowContext();

	const bribes = valueOfWalletClaimableBribes();
	const claimableBribes = $derived<ClaimableBribe[]>(bribes.current?.claimable ?? []);
	// The initiatives whose contract could not be read: what they owe is not listed
	const unread = $derived(bribes.current?.unread ?? []);
	const submit = new Web3FlowSubmit();

	// A claim that couldn't start belonged to the account it was for
	$effect(() => {
		void wallet.address;
		untrack(() => submit.clear());
	});

	// Total claimable BOLD. Bribe tokens differ per initiative, so they have
	// no total: one summed every token's amount into a single number.
	const totalClaimableBold = $derived(claimableBribes.reduce((sum, b) => sum + b.boldAmount, 0n));

	// Check if user has any claimable bribes
	const hasClaimableBribes = $derived(claimableBribes.length > 0);

	async function handleClaimAll() {
		const account = wallet.address;
		if (!account || claimableBribes.length === 0) return;

		await submit.run('claim bribes', async () => {
			const request: ClaimBribesRequest = {
				recipeId: 'claimBribes',
				account,
				claims: claimableBribes.map((b) => ({
					initiative: b.initiative,
					epoch: b.epoch,
					prevLQTYAllocationEpoch: b.prevLQTYAllocationEpoch,
					prevTotalLQTYAllocationEpoch: b.prevTotalLQTYAllocationEpoch
				}))
			};

			await flowContext.start(request);
		});
	}

	async function handleClaimSingle(bribe: ClaimableBribe) {
		const account = wallet.address;
		if (!account) return;

		await submit.run('claim bribe', async () => {
			const request: ClaimBribesRequest = {
				recipeId: 'claimBribes',
				account,
				claims: [
					{
						initiative: bribe.initiative,
						epoch: bribe.epoch,
						prevLQTYAllocationEpoch: bribe.prevLQTYAllocationEpoch,
						prevTotalLQTYAllocationEpoch: bribe.prevTotalLQTYAllocationEpoch
					}
				]
			};

			await flowContext.start(request);
		});
	}
</script>

<div class="claim-bribes-panel">
	<h3 class="panel-title">Claimable Bribes</h3>

	{#if unread.length > 0 && !bribes.error}
		<Alert variant="warning" title="Some bribes could not be read">
			{unread.map((initiative) => initiative.name).join(', ')}: what
			{unread.length === 1 ? 'it owes' : 'they owe'} is not listed.
			<RetryButton retrying={bribes.reading} onclick={() => bribes.refresh()} />
		</Alert>
	{/if}

	{#if bribes.loading}
		<div class="loading-state">
			<LoadingSpinner size="md" />
			<span>Checking for claimable bribes...</span>
		</div>
	{:else if bribes.error}
		<Alert variant="error" title="Error">
			Failed to load claimable bribes
			<RetryButton retrying={bribes.reading} onclick={() => bribes.refresh()} />
		</Alert>
	{:else if !wallet.isConnected}
		<p class="empty-state">Connect wallet to view claimable bribes</p>
	{:else if !hasClaimableBribes}
		<p class="empty-state">
			{unread.length > 0
				? 'No bribes to claim from the other initiatives'
				: 'No bribes available to claim'}
		</p>
	{:else}
		{#if submit.error}
			<Alert variant="error" title="Claim not started">{submit.error}</Alert>
		{/if}
		<div class="bribes-summary">
			<div class="summary-item">
				<span class="summary-label">Total BOLD</span>
				<TokenAmount value={totalClaimableBold} symbol="BOLD" />
			</div>
		</div>

		<div class="bribes-list">
			{#each claimableBribes as bribe (`${bribe.initiative}-${bribe.epoch}`)}
				<div class="bribe-item">
					<div class="bribe-info">
						<span class="bribe-initiative">{bribe.initiativeName}</span>
						<AddressLink address={bribe.initiative} />
						<span class="bribe-epoch">Epoch {bribe.epoch.toString()}</span>
					</div>
					<div class="bribe-amounts">
						{#if bribe.boldAmount > 0n}
							<TokenAmount value={bribe.boldAmount} symbol="BOLD" size="sm" />
						{/if}
						{#if bribe.tokenAmount > 0n}
							<span class="token-amount">
								<Amount value={bribe.tokenAmount} units={bribe.tokenDecimals} decimals={4} />
								<TokenLabel symbol={bribe.tokenSymbol} address={bribe.tokenAddress} />
							</span>
						{/if}
					</div>
					<!-- A scan again after a claim keeps the list up, with its claims
					     held until it lands: what was claimed may still be listed -->
					<Button
						variant="secondary"
						size="sm"
						onclick={() => handleClaimSingle(bribe)}
						disabled={submit.isSubmitting || bribes.reading}
					>
						Claim
					</Button>
				</div>
			{/each}
		</div>

		<div class="actions">
			<Button
				variant="primary"
				size="lg"
				onclick={handleClaimAll}
				disabled={submit.isSubmitting || bribes.reading || !hasClaimableBribes}
			>
				{#if submit.isSubmitting}
					Claiming...
				{:else}
					Claim All Bribes
				{/if}
			</Button>
		</div>
	{/if}
</div>

<style>
	.claim-bribes-panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
		padding: var(--space-20);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.panel-title {
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
		margin: 0;
	}

	.loading-state {
		display: flex;
		align-items: center;
		gap: var(--space-12);
		padding: var(--space-16);
		color: var(--color-content-alt);
	}

	.empty-state {
		padding: var(--space-16);
		text-align: center;
		color: var(--color-content-alt);
		font-size: var(--text-sm);
	}

	.bribes-summary {
		display: flex;
		gap: var(--space-24);
		padding: var(--space-12);
		background-color: var(--color-surface-secondary);
		border-radius: var(--radius-md);
	}

	.summary-item {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.summary-label {
		font-size: var(--text-xs);
		color: var(--color-content-alt);
		text-transform: uppercase;
	}

	.bribes-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
	}

	.bribe-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-12);
		padding: var(--space-12);
		background-color: var(--color-surface-secondary);
		border-radius: var(--radius-md);
	}

	.bribe-info {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-2);
		flex: 1;
	}

	.bribe-initiative {
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
	}

	.bribe-epoch {
		font-size: var(--text-xs);
		color: var(--color-content-alt);
	}

	.bribe-amounts {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: var(--space-2);
	}

	.token-amount {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.actions {
		display: flex;
		justify-content: center;
		padding-top: var(--space-8);
	}
</style>
