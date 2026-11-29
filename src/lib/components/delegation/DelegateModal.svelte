<script lang="ts">
	import type { Delegate, BranchId, Address } from '#lib/types/index.js';
	import { Modal, Input } from '#lib/components/ui/index.js';
	import { delegates } from '#lib/stores/index.js';
	import { isAddress } from 'viem';
	import { Web3Resource } from '#lib/query/index.js';
	import { delegateFigures } from '#lib/models/loan/delegateFigures.js';
	import DelegateBox from './DelegateBox.svelte';

	interface Props {
		branchId: BranchId;
		visible: boolean;
		onClose: () => void;
		onSelectDelegate: (delegate: Delegate) => void;
	}

	let { branchId, visible, onClose, onSelectDelegate }: Props = $props();

	// Search state
	let searchValue = $state('');

	// The list as it opens: read again if the read as the app loaded failed
	$effect(() => {
		if (visible) delegates.ensureLoaded();
	});

	// Get known delegates for this branch
	const knownDelegatesForBranch = $derived(delegates.getKnownDelegatesForBranch(branchId));

	// Filter known delegates by search term
	const filteredKnownDelegates = $derived.by(() => {
		if (!searchValue.trim()) return knownDelegatesForBranch;

		const term = searchValue.toLowerCase();
		return knownDelegatesForBranch.filter(({ groupName, strategy }) => {
			const displayName = strategy.name ? `${groupName} - ${strategy.name}` : groupName;
			return (
				displayName.toLowerCase().includes(term) || strategy.address.toLowerCase().includes(term)
			);
		});
	});

	// Check if searching for an address
	const isSearchingAddress = $derived(
		searchValue.trim().startsWith('0x') && searchValue.trim().length >= 10
	);

	// On-chain data for the branch's known delegates, loaded while the modal is
	// open. A branch switch drops the previous branch's results at once, so
	// they can't be matched (by address) against the new branch's strategies.
	const delegateData = new Web3Resource({
		label: 'load delegates',
		source: () => {
			if (!visible) return null;
			const bid = branchId;
			const addresses = knownDelegatesForBranch.map((d) => d.strategy.address as Address);
			return addresses.length > 0
				? {
						key: ['delegates', bid, addresses],
						read: () => delegates.readDelegates(bid, addresses)
					}
				: null;
		}
	});
	const loadedDelegates = $derived(delegateData.current ?? []);
	const isLoadingDelegates = $derived(delegateData.loading);

	// A pasted address that isn't one of the known delegates is looked up on
	// its own.
	const customLookup = new Web3Resource({
		label: 'load custom delegate',
		// A pasted address, not shown again on the next visit
		forgetUnshown: true,
		source: () => {
			const address = searchValue.trim();
			if (!isSearchingAddress || !isAddress(address)) return null;
			const isKnown = knownDelegatesForBranch.some(
				(d) => d.strategy.address.toLowerCase() === address.toLowerCase()
			);
			if (isKnown) return null;
			// The rate page's read of the delegate a loan is with, so a paste of
			// that one shows at once, while it is read again
			return delegateFigures(branchId, address);
		}
	});
	const customDelegate = $derived(customLookup.current);
	const isLoadingCustom = $derived(customLookup.loading);

	function handleSelect(delegate: Delegate) {
		onSelectDelegate(delegate);
		onClose();
	}

	function getDelegateForStrategy(strategyAddress: string): Delegate | undefined {
		return loadedDelegates.find((d) => d.address.toLowerCase() === strategyAddress.toLowerCase());
	}
</script>

<Modal title="Select Interest Rate Delegate" open={visible} onclose={onClose}>
	<div class="delegate-modal-content">
		<p class="intro">
			Delegates manage your interest rate on your behalf. Choose a delegate that matches your risk
			tolerance.
		</p>

		<div class="search-container">
			<Input
				bind:value={searchValue}
				ariaLabel="Search delegates by name or address"
				placeholder="Search by name or address..."
				type="text"
			/>
		</div>

		<h3 class="section-title">Available Delegates</h3>

		<div class="delegates-list">
			{#if customDelegate && isSearchingAddress}
				<div class="custom-delegate-section">
					<span class="section-label">Custom Delegate</span>
					<DelegateBox delegate={customDelegate} onSelect={handleSelect} selectLabel="Choose" />
				</div>
			{/if}

			{#if isLoadingCustom && isSearchingAddress}
				<div class="loading-state">Loading custom delegate...</div>
			{/if}

			{#if delegates.knownDelegatesLoading}
				<div class="loading-state">Loading delegates...</div>
			{:else if delegates.knownDelegatesError}
				<div class="error-state">Error loading delegates</div>
			{:else if filteredKnownDelegates.length === 0 && searchValue.trim() && !customDelegate}
				<div class="empty-state">
					No delegates found matching "{searchValue}"
				</div>
			{:else}
				{#each filteredKnownDelegates as { groupName, groupUrl, strategy } (strategy.address)}
					{@const delegate = getDelegateForStrategy(strategy.address)}
					{@const displayName = strategy.name ? `${groupName} - ${strategy.name}` : groupName}

					{#if isLoadingDelegates}
						<div class="loading-state">Loading...</div>
					{:else if delegate}
						<DelegateBox
							delegate={{ ...delegate, name: displayName }}
							onSelect={handleSelect}
							selectLabel="Choose"
							url={groupUrl}
						/>
					{:else}
						<div class="unavailable-state">
							{displayName} - Data unavailable
						</div>
					{/if}
				{/each}
			{/if}
		</div>

		<div class="footer">
			<a
				href="https://docs.liquity.org/v2-faq/redemptions-and-delegation#what-is-delegation-of-interest-rates"
				target="_blank"
				rel="noopener noreferrer"
				class="learn-more"
			>
				What is delegation?
			</a>
		</div>
	</div>
</Modal>

<style>
	.delegate-modal-content {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
	}

	.intro {
		font-size: var(--text-base);
		color: var(--color-content-alt);
	}

	.search-container {
		width: 100%;
	}

	.section-title {
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
		margin: 0;
	}

	.delegates-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
		max-height: 400px;
		overflow-y: auto;
	}

	.custom-delegate-section {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
	}

	.section-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
		font-style: italic;
	}

	.loading-state,
	.error-state,
	.empty-state,
	.unavailable-state {
		padding: var(--space-24);
		text-align: center;
		color: var(--color-content-alt);
	}

	.error-state {
		color: var(--color-error-text);
	}

	.footer {
		display: flex;
		justify-content: center;
		padding-top: var(--space-16);
	}

	.learn-more {
		color: var(--color-primary);
		text-decoration: none;
		font-size: var(--text-sm);
	}

	.learn-more:hover {
		text-decoration: underline;
	}
</style>
