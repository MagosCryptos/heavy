<script lang="ts">
	import type { Address, Initiative, InitiativeBribe } from '$lib/types';
	import { governance, wallet } from '$lib/stores';
	import { Button, Alert, LoadingSpinner } from '$lib/components/ui';
	import { Amount, TokenAmount } from '$lib/components/display';
	import {
		txContext,
		getClaimBribesFlowDefinition,
		type ClaimBribesRequest
	} from '$lib/transactions';
	import { wagmiConfig } from '$lib/web3';
	import { readContract } from '@wagmi/core';
	import { BribeInitiative } from '$lib/abi';

	interface ClaimableBribe {
		initiative: Address;
		initiativeName: string;
		epoch: bigint;
		boldAmount: bigint;
		tokenAmount: bigint;
		tokenSymbol?: string;
		prevLQTYAllocationEpoch: bigint;
		prevTotalLQTYAllocationEpoch: bigint;
	}

	let claimableBribes = $state<ClaimableBribe[]>([]);
	let isLoading = $state(false);
	let isClaiming = $state(false);
	let error = $state<string | null>(null);

	// Monotonic id of the latest fetch. A slower earlier run that settles after
	// a newer one is ignored, so overlapping fetches (mount + userState changes
	// + post-claim refresh) can't clobber fresh results with stale ones.
	let fetchToken = 0;

	// Get bribe initiatives the user has voted for
	const userBribeInitiatives = $derived.by(() => {
		if (!governance.userState) return [];

		return governance.userState.allocations
			.filter((a) => a.voteLQTY > 0n) // Only "for" votes earn bribes
			.map((a) => {
				const initiative = governance.initiatives.find(
					(i) => i.address.toLowerCase() === a.initiative.toLowerCase()
				);
				return initiative;
			})
			.filter((i): i is Initiative => i !== undefined && i.isBribeInitiative);
	});

	// Total claimable amounts
	const totalClaimableBold = $derived(
		claimableBribes.reduce((sum, b) => sum + b.boldAmount, 0n)
	);
	const totalClaimableTokens = $derived(
		claimableBribes.reduce((sum, b) => sum + b.tokenAmount, 0n)
	);

	// Check if user has any claimable bribes
	const hasClaimableBribes = $derived(claimableBribes.length > 0);

	async function fetchClaimableBribes() {
		if (!wallet.address || !governance.governanceState) return;

		const token = ++fetchToken;
		isLoading = true;
		error = null;
		claimableBribes = [];

		try {
			const currentEpoch = governance.governanceState.epoch;
			const bribeInitiatives = userBribeInitiatives;

			if (bribeInitiatives.length === 0) {
				isLoading = false;
				return;
			}

			const newClaimableBribes: ClaimableBribe[] = [];

			// Check past epochs for each bribe initiative
			for (const initiative of bribeInitiatives) {
				// Get the most recent user epoch and total epoch for proofs
				const [mostRecentUserEpoch, mostRecentTotalEpoch] = await Promise.all([
					readContract(wagmiConfig, {
						abi: BribeInitiative,
						address: initiative.address,
						functionName: 'getMostRecentUserEpoch',
						args: [wallet.address as Address]
					}),
					readContract(wagmiConfig, {
						abi: BribeInitiative,
						address: initiative.address,
						functionName: 'getMostRecentTotalEpoch'
					})
				]);

				// Check last few epochs for unclaimed bribes
				const epochsToCheck = Math.min(Number(currentEpoch), 10);

				for (let e = 1; e <= epochsToCheck; e++) {
					const epoch = currentEpoch - BigInt(e);
					if (epoch <= 0n) continue;

					// Check if already claimed
					const claimed = await readContract(wagmiConfig, {
						abi: BribeInitiative,
						address: initiative.address,
						functionName: 'claimedBribeAtEpoch',
						args: [wallet.address as Address, epoch]
					});

					if (claimed) continue;

					// Get bribe amount for this epoch
					const bribeData = await readContract(wagmiConfig, {
						abi: BribeInitiative,
						address: initiative.address,
						functionName: 'bribeByEpoch',
						args: [epoch]
					}) as [bigint, bigint, bigint];

					const [remainingBold, remainingToken] = bribeData;

					// Skip if no bribes available
					if (remainingBold === 0n && remainingToken === 0n) continue;

					// Get user's allocation at this epoch to verify they can claim
					const userAllocation = await readContract(wagmiConfig, {
						abi: BribeInitiative,
						address: initiative.address,
						functionName: 'lqtyAllocatedByUserAtEpoch',
						args: [wallet.address as Address, epoch]
					}) as [bigint, bigint, bigint, bigint];

					const [voteLQTY] = userAllocation;

					// Skip if user didn't vote for this initiative in this epoch
					if (voteLQTY === 0n) continue;

					// Find the previous epoch where user and total allocations changed
					// For simplicity, use the most recent epochs as proofs
					// (The contract uses these to verify allocation history)
					const prevUserEpoch = epoch > mostRecentUserEpoch ? mostRecentUserEpoch : epoch - 1n;
					const prevTotalEpoch = epoch > mostRecentTotalEpoch ? mostRecentTotalEpoch : epoch - 1n;

					// Get token symbol
					const bribe = governance.initiativeBribes[initiative.address];

					newClaimableBribes.push({
						initiative: initiative.address,
						initiativeName: initiative.name,
						epoch,
						boldAmount: remainingBold,
						tokenAmount: remainingToken,
						tokenSymbol: bribe?.tokenSymbol,
						prevLQTYAllocationEpoch: prevUserEpoch > 0n ? prevUserEpoch : 0n,
						prevTotalLQTYAllocationEpoch: prevTotalEpoch > 0n ? prevTotalEpoch : 0n
					});
				}
			}

			if (token !== fetchToken) return; // superseded by a newer fetch
			claimableBribes = newClaimableBribes;
		} catch (err) {
			if (token !== fetchToken) return;
			console.error('Failed to fetch claimable bribes:', err);
			error = 'Failed to load claimable bribes';
		} finally {
			if (token === fetchToken) isLoading = false;
		}
	}

	async function handleClaimAll() {
		if (!wallet.address || claimableBribes.length === 0) return;

		isClaiming = true;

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
			await txContext.startFlow(request, flowDef);

			// Refresh claimable bribes after claiming
			await fetchClaimableBribes();
		} catch (err) {
			console.error('Failed to claim bribes:', err);
			error = 'Failed to claim bribes';
		} finally {
			isClaiming = false;
		}
	}

	async function handleClaimSingle(bribe: ClaimableBribe) {
		if (!wallet.address) return;

		isClaiming = true;

		try {
			const request: ClaimBribesRequest = {
				flowId: 'claimBribes',
				account: wallet.address as Address,
				claims: [{
					initiative: bribe.initiative,
					epoch: bribe.epoch,
					prevLQTYAllocationEpoch: bribe.prevLQTYAllocationEpoch,
					prevTotalLQTYAllocationEpoch: bribe.prevTotalLQTYAllocationEpoch
				}]
			};

			const flowDef = getClaimBribesFlowDefinition(request);
			await txContext.startFlow(request, flowDef);

			// Refresh claimable bribes after claiming
			await fetchClaimableBribes();
		} catch (err) {
			console.error('Failed to claim bribe:', err);
			error = 'Failed to claim bribe';
		} finally {
			isClaiming = false;
		}
	}

	// Refetch whenever the inputs change. Reading userBribeInitiatives tracks
	// both userState and initiatives, so a late-loading initiatives list also
	// triggers a refetch (previously it could be missed). The token guard in
	// fetchClaimableBribes keeps overlapping runs from racing.
	$effect(() => {
		void userBribeInitiatives;
		if (wallet.address && governance.governanceState) {
			fetchClaimableBribes();
		}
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
			<Button variant="secondary" size="sm" onclick={fetchClaimableBribes}>
				Retry
			</Button>
		</Alert>
	{:else if !wallet.isConnected}
		<p class="empty-state">Connect wallet to view claimable bribes</p>
	{:else if !hasClaimableBribes}
		<p class="empty-state">No bribes available to claim</p>
	{:else}
		<div class="bribes-summary">
			<div class="summary-item">
				<span class="summary-label">Total BOLD</span>
				<TokenAmount value={Number(totalClaimableBold) / 1e18} symbol="BOLD" />
			</div>
			{#if totalClaimableTokens > 0n}
				<div class="summary-item">
					<span class="summary-label">Total Tokens</span>
					<Amount value={Number(totalClaimableTokens) / 1e18} decimals={4} />
				</div>
			{/if}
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
							<TokenAmount value={Number(bribe.boldAmount) / 1e18} symbol="BOLD" size="sm" />
						{/if}
						{#if bribe.tokenAmount > 0n}
							<span class="token-amount">
								<Amount value={Number(bribe.tokenAmount) / 1e18} decimals={4} />
								{bribe.tokenSymbol ?? 'tokens'}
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
