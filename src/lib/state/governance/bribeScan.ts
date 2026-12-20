// What a wallet can claim from the initiatives' bribes. The scan itself is
// governance/bribes.ts; this gives it the app's own readers of the allocation
// history, so a panel doesn't choose them.

import {
	scanClaimableBribes,
	type BribeScan,
	type ClaimableBribe
} from '#lib/internals/governance/bribes.js';
import {
	fetchTotalAllocationHistory,
	fetchUserAllocationHistory
} from '#lib/internals/governance/readers.js';

export type { BribeScan, ClaimableBribe };

export function scanBribes(
	inputs: Omit<Parameters<typeof scanClaimableBribes>[0], 'readUserHistory' | 'readTotalHistory'>
) {
	return scanClaimableBribes({
		...inputs,
		readUserHistory: fetchUserAllocationHistory,
		readTotalHistory: fetchTotalAllocationHistory
	});
}
