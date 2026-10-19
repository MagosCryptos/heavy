import { isAddress } from 'viem';
import { expectArray } from './fetchJson.js';
import { httpsUrl } from './safeUrl.js';

// Schema for known delegates from external URL
export interface KnownDelegateStrategy {
	name: string;
	address: string;
	branches: string[]; // Collateral symbols like "ETH", "WSTETH"
	hide?: boolean;
}

export type KnownDelegates = {
	name: string;
	/** https: only; dropped otherwise, since it becomes a link */
	url?: string;
	strategies: KnownDelegateStrategy[];
}[];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

function parseStrategy(value: unknown): KnownDelegateStrategy | null {
	if (!isRecord(value)) return null;
	const { name, address, branches, hide } = value;
	// The address goes into contract reads and subgraph ids
	if (typeof address !== 'string' || !isAddress(address, { strict: false })) return null;
	if (!Array.isArray(branches) || !branches.every((b) => typeof b === 'string')) return null;
	return {
		name: typeof name === 'string' ? name : '',
		address,
		branches,
		...(typeof hide === 'boolean' && { hide })
	};
}

/**
 * The validate hook for the known delegates list: keeps well-formed groups
 * and strategies, drops a strategy whose address isn't one, and drops a
 * group link that isn't https:.
 */
export function parseKnownDelegates(data: unknown): KnownDelegates {
	return expectArray(data).flatMap((value) => {
		if (!isRecord(value) || typeof value.name !== 'string' || !Array.isArray(value.strategies)) {
			return [];
		}
		const strategies = value.strategies
			.map(parseStrategy)
			.filter((s): s is KnownDelegateStrategy => s !== null);
		return [{ name: value.name, url: httpsUrl(value.url), strategies }];
	});
}
