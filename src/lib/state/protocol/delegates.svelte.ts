// Delegates state object for batch delegation management
import { KNOWN_DELEGATES_URL, getBranch } from '#lib/internals/web3/env.js';
import type { Address, BranchId, Delegate } from '#lib/types/index.js';
import { readBatchManagers } from '#lib/internals/troves/batchManagers.js';
import { fetchJson } from '#lib/utils/fetchJson.js';
import { Web3Value } from '#lib/web3state/index.js';
import { shortAddress } from '#lib/utils/format.js';
import {
	parseKnownDelegates,
	type KnownDelegates,
	type KnownDelegateStrategy
} from '#lib/utils/knownDelegates.js';

/** The list of known delegates, from the URL configured */
export function readKnownDelegates(): Promise<KnownDelegates> {
	return fetchJson(KNOWN_DELEGATES_URL, { validate: parseKnownDelegates });
}

class Delegates {
	// Known delegates from external URL, when a list is configured: read once,
	// as the delegate picker comes to show it or a delegate is named from it,
	// and again as the picker opens only if that read failed. No transaction
	// changes a list of names
	#known = new Web3Value({
		label: 'fetch known delegates',
		read: readKnownDelegates,
		of: () => (KNOWN_DELEGATES_URL ? [] : null),
		every: Infinity,
		freshFor: Infinity,
		invalidatedBy: []
	});

	// Getters, not $deriveds: a page that reads one shows the list, which a
	// state object's $derived in between would hide from it (Web3Value)
	get knownDelegates(): KnownDelegates | null {
		return this.#known.current;
	}

	get knownDelegatesLoading(): boolean {
		return this.#known.loading;
	}

	get knownDelegatesError(): string | null {
		return this.#known.error?.message ?? null;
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
	 * Get display name for a delegate address, from `known`: the list held by default
	 */
	getDelegateDisplayName(
		address: Address,
		known: KnownDelegates | null = this.knownDelegates
	): string | undefined {
		if (!known) return undefined;

		for (const group of known) {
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
	 * The batch managers at these addresses on a branch, read now and kept
	 * nowhere, named as the list names them. It waits for the list, which no
	 * page may have shown yet: a delegate read before it landed kept its
	 * address for a name. With no list, or one that can't be read, the address
	 * is the name.
	 */
	async readDelegates(branchId: BranchId, addresses: Address[]): Promise<Delegate[]> {
		const [managers, known] = await Promise.all([
			readBatchManagers(branchId, addresses),
			this.#known.loadedValue().catch(() => null)
		]);
		return managers.map((manager) => ({
			...manager,
			name: this.getDelegateDisplayName(manager.address, known) ?? shortAddress(manager.address)
		}));
	}

	/** One batch manager, as `readDelegates` reads them; null when it isn't one */
	async readDelegate(branchId: BranchId, address: Address): Promise<Delegate | null> {
		const delegates = await this.readDelegates(branchId, [address]);
		return delegates[0] ?? null;
	}
}

export const delegates = new Delegates();
