// Delegates store for batch delegation management
import { KNOWN_DELEGATES_URL, getBranch } from '#lib/internals/web3/env.js';
import type { Address, BranchId, Delegate } from '#lib/types/index.js';
import { readBatchManagers } from '#lib/internals/troves/batchManagers.js';
import { fetchJson } from '#lib/utils/fetchJson.js';
import { Web3Query } from '#lib/query/index.js';
import { shortAddress } from '#lib/utils/format.js';
import {
	parseKnownDelegates,
	type KnownDelegates,
	type KnownDelegateStrategy
} from '#lib/utils/knownDelegates.js';

class DelegatesStore {
	// Known delegates from external URL
	#known = new Web3Query<KnownDelegates>({
		key: ['knownDelegates'],
		read: () => fetchJson(KNOWN_DELEGATES_URL, { validate: parseKnownDelegates }),
		label: 'fetch known delegates'
	});
	knownDelegates = $derived(this.#known.current);
	knownDelegatesLoading = $derived(this.#known.loading);
	knownDelegatesError = $derived(this.#known.error?.message ?? null);

	constructor() {
		// Read once, as the stores load, when a list is configured
		if (KNOWN_DELEGATES_URL) this.#known.refresh();
	}

	/**
	 * Read the list unless it is held, without waiting: the delegate picker
	 * calls it as it opens, so a read that failed before (the one as the stores
	 * load) is read again, not shown as an error until a reload
	 */
	ensureLoaded(): void {
		if (KNOWN_DELEGATES_URL) this.#known.ensureLoaded();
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

	/** The batch managers at these addresses on a branch, read now and kept nowhere, named as the list names them */
	async readDelegates(branchId: BranchId, addresses: Address[]): Promise<Delegate[]> {
		const managers = await readBatchManagers(branchId, addresses);
		return managers.map((manager) => ({
			...manager,
			name: this.getDelegateDisplayName(manager.address) ?? shortAddress(manager.address)
		}));
	}

	/** One batch manager, as `readDelegates` reads them; null when it isn't one */
	async readDelegate(branchId: BranchId, address: Address): Promise<Delegate | null> {
		const delegates = await this.readDelegates(branchId, [address]);
		return delegates[0] ?? null;
	}
}

export const delegates = new DelegatesStore();
