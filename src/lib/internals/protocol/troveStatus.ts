import type { TroveStatus } from '#lib/types/index.js';

/**
 * Statuses a trove can hold while it still exists on-chain with collateral and
 * debt. `redeemed` is set by the subgraph on *any* redemption, including a
 * partial one that leaves the loan open — so it is a live loan, not a closure.
 */
export function isLiveTroveStatus(status: TroveStatus): boolean {
	return status === 'active' || status === 'redeemed';
}
