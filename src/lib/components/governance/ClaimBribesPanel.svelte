<script lang="ts">
	import { untrack } from 'svelte';
	import type { Address, Initiative, InitiativeBribe } from '#lib/types/index.js';
	import { governance, wallet } from '#lib/stores/index.js';
	import { votingPower, EPOCH_DURATION } from '#lib/stores/governance.svelte.js';
	import { Button, Alert, LoadingSpinner } from '#lib/components/ui/index.js';
	import { Amount, TokenAmount, TokenLabel } from '#lib/components/display/index.js';
	import {
		txContext,
		getClaimBribesFlowDefinition,
		describeFlowStartError,
		type ClaimBribesRequest
	} from '#lib/transactions/index.js';
	import { wagmiConfig } from '#lib/web3/index.js';
	import { readContracts } from '@wagmi/core';
	import { BribeInitiative } from '#lib/abi/index.js';

	// Match the reference frontend's bribe scan window.
	const BRIBING_CHECK_EPOCH_LIMIT = 52;

	interface ClaimableBribe {
		initiative: Address;
		initiativeName: string;
		epoch: bigint;
		boldAmount: bigint;
		tokenAmount: bigint;
		tokenSymbol?: string;
		tokenAddress?: Address;
		prevLQTYAllocationEpoch: bigint;
		prevTotalLQTYAllocationEpoch: bigint;
	}

	let claimableBribes = $state<ClaimableBribe[]>([]);
	let isLoading = $state(false);
	let isClaiming = $state(false);
	let error = $state<string | null>(null);
	// Why a claim could not start. Apart from `error`, which is the scan's and
	// replaces the list: the bribes found are still there to claim, and the
	// retry is pressing Claim again, not scanning again.
	let startError = $state<string | null>(null);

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
		startError = null;
		claimableBribes = [];

		try {
			const currentEpoch = governance.governanceState.epoch;
			const epochStart = governance.governanceState.epochStart;

			// Only completed epochs are claimable (the current epoch is still open).
			// Scan up to BRIBING_CHECK_EPOCH_LIMIT completed epochs, like the reference.
			const completedEpochs = Number(currentEpoch) - 1;
			if (completedEpochs < 1 || bribeInitiatives.length === 0) {
				isLoading = false;
				return;
			}
			const epochsToCheck = Math.min(completedEpochs, BRIBING_CHECK_EPOCH_LIMIT);
			const startEpoch = Math.max(1, completedEpochs - epochsToCheck + 1);

			// The on-chain claim requires, for each claimed epoch, the exact epoch
			// at which the user's (and the total) allocation was last set at or
			// before that epoch — the "predecessor" allocation epoch. Read it from
			// allocation history (newest-first) rather than guessing epoch-1.
			const account = wallet.address as Address;
			const initiatives = bribeInitiatives;
			const userHistory = (await governance.fetchUserAllocationHistory(account)).sort(
				(a, b) => b.epoch - a.epoch
			);
			if (signal.aborted) return;

			const newClaimableBribes: ClaimableBribe[] = [];

			// Check past epochs for each bribe initiative
			for (const initiative of initiatives) {
				const userAllocs = userHistory.filter(
					(a) => a.initiative.toLowerCase() === initiative.address.toLowerCase()
				);
				const totalAllocs = (await governance.fetchTotalAllocationHistory(initiative.address)).sort(
					(a, b) => b.epoch - a.epoch
				);
				if (signal.aborted) return;

				// One batched multicall per initiative: [claimedBribeAtEpoch,
				// bribeByEpoch] interleaved across the whole epoch window.
				const contracts = [];
				for (let epoch = startEpoch; epoch <= completedEpochs; epoch++) {
					const e = BigInt(epoch);
					contracts.push({
						abi: BribeInitiative,
						address: initiative.address,
						functionName: 'claimedBribeAtEpoch' as const,
						args: [account, e] as const
					});
					contracts.push({
						abi: BribeInitiative,
						address: initiative.address,
						functionName: 'bribeByEpoch' as const,
						args: [e] as const
					});
				}
				const results = await readContracts(wagmiConfig, { allowFailure: false, contracts });
				if (signal.aborted) return;

				for (let epoch = startEpoch; epoch <= completedEpochs; epoch++) {
					const base = (epoch - startEpoch) * 2;
					const claimed = results[base] as boolean;
					if (claimed) continue;

					const [remainingBold, remainingToken, claimedVotes] = results[base + 1] as [
						bigint,
						bigint,
						bigint
					];
					// Skip if no bribes available
					if (remainingBold === 0n && remainingToken === 0n) continue;

					const epochBig = BigInt(epoch);

					// Predecessor allocations active at this epoch (history is desc,
					// so the first entry with epoch <= this one is the active one).
					const userAllocation = userAllocs.find((a) => a.epoch <= epoch);
					const totalAllocation = totalAllocs.find((a) => a.epoch <= epoch);

					// Skip if the user didn't have a "for" vote active at this epoch
					if (!userAllocation || userAllocation.voteLQTY === 0n || !totalAllocation) continue;

					// User's share of the bribe is pro-rata by voting power measured
					// at the epoch's end: userVp / (totalVp - alreadyClaimedVp).
					const epochEnd = epochStart - (currentEpoch - epochBig) * EPOCH_DURATION + EPOCH_DURATION;
					const userVp = votingPower(userAllocation.voteLQTY, userAllocation.voteOffset, epochEnd);
					const totalVp = votingPower(
						totalAllocation.voteLQTY,
						totalAllocation.voteOffset,
						epochEnd
					);
					const remainingVp = totalVp - claimedVotes;
					if (remainingVp <= 0n || userVp <= 0n) continue;

					const userShare = userVp <= remainingVp ? userVp : remainingVp;
					const boldAmount = (remainingBold * userShare) / remainingVp;
					const tokenAmount = (remainingToken * userShare) / remainingVp;
					if (boldAmount === 0n && tokenAmount === 0n) continue;

					// Get token symbol
					const bribe = governance.initiativeBribes[initiative.address];

					newClaimableBribes.push({
						initiative: initiative.address,
						initiativeName: initiative.name,
						epoch: epochBig,
						boldAmount,
						tokenAmount,
						tokenSymbol: bribe?.tokenSymbol,
						tokenAddress: initiative.bribeToken,
						prevLQTYAllocationEpoch: BigInt(userAllocation.epoch),
						prevTotalLQTYAllocationEpoch: BigInt(totalAllocation.epoch)
					});
				}
			}

			claimableBribes = newClaimableBribes;
		} catch (err) {
			if (signal.aborted) return;
			console.error('Failed to fetch claimable bribes:', err);
			error = 'Failed to load claimable bribes';
		} finally {
			if (!signal.aborted) isLoading = false;
		}
	}

	async function handleClaimAll() {
		if (!wallet.address || claimableBribes.length === 0) return;

		isClaiming = true;
		startError = null;

		try {
			const request: ClaimBribesRequest = {
				flowId: 'claimBribes',
				account: wallet.address as Address,
				claims: claimableBribes.map((b) => ({
					initiative: b.initiative,
					epoch: b.epoch,
					prevLQTYAllocationEpoch: b.prevLQTYAllocationEpoch,
					prevTotalLQTYAllocationEpoch: b.prevTotalLQTYAllocationEpoch
				}))
			};

			const flowDef = getClaimBribesFlowDefinition(request);
			await txContext.startFlow(request, flowDef, { onSuccess: fetchClaimableBribes });
		} catch (err) {
			console.error('Failed to claim bribes:', err);
			startError = describeFlowStartError(err);
		} finally {
			isClaiming = false;
		}
	}

	async function handleClaimSingle(bribe: ClaimableBribe) {
		if (!wallet.address) return;

		isClaiming = true;
		startError = null;

		try {
			const request: ClaimBribesRequest = {
				flowId: 'claimBribes',
				account: wallet.address as Address,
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
			await txContext.startFlow(request, flowDef, { onSuccess: fetchClaimableBribes });
		} catch (err) {
			console.error('Failed to claim bribe:', err);
			startError = describeFlowStartError(err);
		} finally {
			isClaiming = false;
		}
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
				startError = null;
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
		{#if startError}
			<Alert variant="error" title="Claim not started">{startError}</Alert>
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
						disabled={isClaiming}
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
				disabled={isClaiming || !hasClaimableBribes}
			>
				{#if isClaiming}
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
