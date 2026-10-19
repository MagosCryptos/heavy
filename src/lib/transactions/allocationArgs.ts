// What allocateLQTY takes for the initiatives to vote or veto on: three lists
// that line up by position, one entry per initiative. They are built here from
// the allocations, so no caller can hand over lists of different lengths.

import type { Address } from '#lib/types/index.js';
import type { InitiativeAllocation } from './types.js';

export function allocationArgs(allocations: readonly InitiativeAllocation[]): {
	initiatives: Address[];
	votes: bigint[];
	vetoes: bigint[];
} {
	// Amounts are computed at the UI level (from percentage allocations) and
	// passed through as raw LQTY. An allocation of 0 is dropped: allocateLQTY
	// reverts the whole call with "Governance: voting nothing" on it, and a
	// slider dragged to 0% (or a dust share that floors to 0) means "no
	// allocation", which the reset list already covers.
	const kept = allocations.filter((a) => a.amount > 0n);
	return {
		initiatives: kept.map((a) => a.initiative),
		votes: kept.map((a) => (a.vote === 'for' ? a.amount : 0n)),
		vetoes: kept.map((a) => (a.vote === 'against' ? a.amount : 0n))
	};
}
