<script lang="ts">
	import { untrack } from 'svelte';
	import { onInvalidate } from '#lib/utils/invalidation.js';
	import type { Initiative } from '#lib/types/index.js';
	import { governance, wallet } from '#lib/stores/index.js';
	import { scanClaimableBribes, type ClaimableBribe } from '#lib/governance/bribes.js';
	import {
		fetchTotalAllocationHistory,
		fetchUserAllocationHistory
	} from '#lib/governance/readers.js';
	import { Button, Alert, LoadingSpinner } from '#lib/components/ui/index.js';
	import { Amount, TokenAmount, TokenLabel } from '#lib/components/display/index.js';
	import {
		txContext,
		getClaimBribesFlowDefinition,
		FlowAction,
		type ClaimBribesRequest
	} from '#lib/transactions/index.js';

	let claimableBribes = $state<ClaimableBribe[]>([]);
	let isLoading = $state(false);
	const submit = new FlowAction();
	let error = $state<string | null>(null);

	// The scan in flight. A new scan aborts it, so a superseded scan stops
	// sending reads instead of finishing in the background, and its results
	// can't land over a newer scan's.
	let scan: AbortController | null = null;

	// All bribe initiatives — not just currently-voted ones. The store's
	// initiatives list already merges historically-voted initiatives, so a bribe
	// voted for in a past epoch but since reset to 0 still gets scanned (its
	// unclaimed bribes are found via allocation history below).
	const bribeInitiatives = $derived(
		governance.initiatives.filter((i): i is Initiative => i.isBribeInitiative)
	);

	// What a scan depends on, as one string. The store replaces its objects on
	// every refresh with equal contents, and an effect on the objects
	// themselves started the scan over 3–4 times per visit.
	const scanKey = $derived(
		wallet.address && governance.governanceState
			? [
					governance.governanceState.epoch,
					wallet.address.toLowerCase(),
					...bribeInitiatives.map((i) => i.address.toLowerCase()).sort()
				].join(':')
			: null
	);

	// Total claimable BOLD. Bribe tokens differ per initiative, so they have
	// no total: one summed every token's amount into a single number.
	const totalClaimableBold = $derived(claimableBribes.reduce((sum, b) => sum + b.boldAmount, 0n));

	// Check if user has any claimable bribes
	const hasClaimableBribes = $derived(claimableBribes.length > 0);

	async function fetchClaimableBribes() {
		if (!wallet.address || !governance.governanceState) return;

		scan?.abort();
		const controller = new AbortController();
		scan = controller;
		const { signal } = controller;
		isLoading = true;
		error = null;
		submit.clear();
		claimableBribes = [];

		try {
			const found = await scanClaimableBribes({
				account: wallet.address,
				initiatives: bribeInitiatives,
				epoch: governance.governanceState.epoch,
				epochStart: governance.governanceState.epochStart,
				readUserHistory: fetchUserAllocationHistory,
				readTotalHistory: fetchTotalAllocationHistory,
				tokenSymbolOf: (initiative) => governance.initiativeBribes[initiative]?.tokenSymbol,
				signal
			});
			// A newer scan has begun and will have its own say
			if (found === null) return;

			claimableBribes = found;
		} catch (err) {
			if (signal.aborted) return;
			console.error('Failed to fetch claimable bribes:', err);
			error = 'Failed to load claimable bribes';
		} finally {
			if (!signal.aborted) isLoading = false;
		}
	}

	// A claim changes what is left to claim: scan again
	$effect(() => onInvalidate('stake', fetchClaimableBribes));

	async function handleClaimAll() {
		const account = wallet.address;
		if (!account || claimableBribes.length === 0) return;

		await submit.run('claim bribes', async () => {
			const request: ClaimBribesRequest = {
				flowId: 'claimBribes',
				account,
				claims: claimableBribes.map((b) => ({
					initiative: b.initiative,
					epoch: b.epoch,
					prevLQTYAllocationEpoch: b.prevLQTYAllocationEpoch,
					prevTotalLQTYAllocationEpoch: b.prevTotalLQTYAllocationEpoch
				}))
			};

			const flowDef = getClaimBribesFlowDefinition(request);
			await txContext.startFlow(request, flowDef);
		});
	}

	async function handleClaimSingle(bribe: ClaimableBribe) {
		const account = wallet.address;
		if (!account) return;

		await submit.run('claim bribe', async () => {
			const request: ClaimBribesRequest = {
				flowId: 'claimBribes',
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

			const flowDef = getClaimBribesFlowDefinition(request);
			await txContext.startFlow(request, flowDef);
		});
	}

	// Scan when the epoch, the account or the set of bribe initiatives changes,
	// and stop a scan still running when the panel goes away
	$effect(() => {
		if (scanKey === null) {
			// No account to scan for. The scan cut short here never reaches its
			// `finally`, so the spinner and the last account's results go now.
			untrack(() => {
				scan?.abort();
				isLoading = false;
				error = null;
				submit.clear();
				claimableBribes = [];
			});
			return;
		}
		untrack(fetchClaimableBribes);
		return () => scan?.abort();
	});
</script>

<div class="claim-bribes-panel">
	<h3 class="panel-title">Claimable Bribes</h3>

	{#if isLoading}
		<div class="loading-state">
			<LoadingSpinner size="md" />
			<span>Checking for claimable bribes...</span>
		</div>
	{:else if error}
		<Alert variant="error" title="Error">
			{error}
			<Button variant="secondary" size="sm" onclick={fetchClaimableBribes}>Retry</Button>
		</Alert>
	{:else if !wallet.isConnected}
		<p class="empty-state">Connect wallet to view claimable bribes</p>
	{:else if !hasClaimableBribes}
		<p class="empty-state">No bribes available to claim</p>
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
						<span class="bribe-epoch">Epoch {bribe.epoch.toString()}</span>
					</div>
					<div class="bribe-amounts">
						{#if bribe.boldAmount > 0n}
							<TokenAmount value={bribe.boldAmount} symbol="BOLD" size="sm" />
						{/if}
						{#if bribe.tokenAmount > 0n}
							<span class="token-amount">
								<Amount value={bribe.tokenAmount} decimals={4} />
								<TokenLabel symbol={bribe.tokenSymbol} address={bribe.tokenAddress} />
							</span>
						{/if}
					</div>
					<Button
						variant="secondary"
						size="sm"
						onclick={() => handleClaimSingle(bribe)}
						disabled={submit.isSubmitting}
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
				disabled={submit.isSubmitting || !hasClaimableBribes}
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
