// Delegates store for batch delegation management
import { KNOWN_DELEGATES_URL, getBranch } from '#lib/internals/web3/env.js';
import type { Address, BranchId, Delegate } from '#lib/types/index.js';
import { readBatchManagers } from '#lib/internals/troves/batchManagers.js';
import { fetchJson } from '#lib/utils/fetchJson.js';
import { CachedResource } from '#lib/utils/reactive/cachedResource.svelte.js';
import { shortAddress } from '#lib/utils/format.js';
import {
	parseKnownDelegates,
	type KnownDelegates,
	type KnownDelegateStrategy
} from '#lib/utils/knownDelegates.js';

class DelegatesStore {
	// Known delegates from external URL
	#known = new CachedResource<KnownDelegates>({
		key: ['knownDelegates'],
		read: () => fetchJson(KNOWN_DELEGATES_URL, { validate: parseKnownDelegates }),
		label: 'fetch known delegates',
		fallbackMessage: 'Failed to fetch'
	});
	knownDelegates = $derived(this.#known.current);
	knownDelegatesLoading = $derived(this.#known.loading);
	knownDelegatesError = $derived(this.#known.error?.message ?? null);

	constructor() {
		// Fetch known delegates on init if URL is configured
		if (KNOWN_DELEGATES_URL) {
			this.fetchKnownDelegates();
		}
	}

	/**
	 * Fetch known delegates from external URL
	 */
	async fetchKnownDelegates(): Promise<void> {
		if (!KNOWN_DELEGATES_URL) {
			this.#known.clear();
			return;
		}

		await this.#known.fetch();
	}

	/**
	 * Get known delegates filtered by branch
	 */
	getKnownDelegatesForBranch(branchId: BranchId): Array<{
		groupName: string;
		groupUrl?: string;
		strategy: KnownDelegateStrategy;
	}> {
		if (!this.knownDelegates) return [];

		const branch = getBranch(branchId);
		const branchSymbol = branch.symbol.toLowerCase();
		const results: Array<{
			groupName: string;
			groupUrl?: string;
			strategy: KnownDelegateStrategy;
		}> = [];

		for (const group of this.knownDelegates) {
			for (const strategy of group.strategies) {
				if (!strategy.hide && strategy.branches.some((b) => b.toLowerCase() === branchSymbol)) {
					results.push({
						groupName: group.name,
						groupUrl: group.url,
						strategy
					});
				}
			}
		}

		return results;
	}

	/**
	 * Get display name for a delegate address
	 */
	getDelegateDisplayName(address: Address): string | undefined {
		if (!this.knownDelegates) return undefined;

		for (const group of this.knownDelegates) {
			const strategy = group.strategies.find(
				(s) => s.address.toLowerCase() === address.toLowerCase()
			);
			if (strategy) {
				return strategy.name ? `${group.name} - ${strategy.name}` : group.name;
			}
		}
		return undefined;
	}

	/**
	 * Fetch delegates by addresses for a branch
	 */
	async fetchDelegates(branchId: BranchId, addresses: Address[]): Promise<Delegate[]> {
		const managers = await readBatchManagers(branchId, addresses);
		return managers.map((manager) => ({
			...manager,
			name: this.getDelegateDisplayName(manager.address) ?? shortAddress(manager.address)
		}));
	}

	/**
	 * Fetch a single delegate
	 */
	async fetchDelegate(branchId: BranchId, address: Address): Promise<Delegate | null> {
		const delegates = await this.fetchDelegates(branchId, [address]);
		return delegates[0] ?? null;
	}
}

export const delegates = new DelegatesStore();
