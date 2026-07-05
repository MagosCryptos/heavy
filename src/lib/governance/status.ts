// Shared initiative-status helpers
//
// Single source of truth for mapping the Governance contract's numeric
// initiative state and deciding what an initiative's status allows: new
// vote allocations may only go to active initiatives, while votes on
// inactive ones must be reset (never re-submitted).

import type { Address, InitiativeStatus, VoteAllocations } from '$lib/types';

export function initiativeStatusFromNumber(status: number): InitiativeStatus {
	const statuses: Record<number, InitiativeStatus> = {
		0: 'nonexistent',
		1: 'warmup',
		2: 'skip',
		3: 'claimable',
		4: 'claimed',
		5: 'unregisterable',
		6: 'disabled'
	};
	return statuses[status] ?? 'nonexistent';
}

/**
 * An initiative can receive new allocations only in these states; votes on
 * inactive initiatives must be reset, not re-allocated.
 */
export function isInitiativeStatusActive(status: InitiativeStatus): boolean {
	return (
		status !== 'disabled' &&
		status !== 'nonexistent' &&
		status !== 'unregisterable' &&
		status !== 'warmup'
	);
}

/** Display labels for initiative statuses */
export const INITIATIVE_STATUS_LABELS: Record<InitiativeStatus, string> = {
	skip: 'Active',
	claimable: 'Active',
	claimed: 'Active',
	warmup: 'Warm-up period',
	unregisterable: 'Unregistering',
	disabled: 'Disabled',
	nonexistent: 'Inactive'
};

/**
 * Drop vote allocations whose initiative cannot receive votes: submitting
 * them makes allocateLQTY revert on-chain. Missing status is treated as
 * inactive so a failed status read can never submit votes to a dead
 * initiative.
 */
export function filterVoteAllocationsForSubmission(
	voteAllocations: VoteAllocations,
	statuses: Record<Address, InitiativeStatus>
): VoteAllocations {
	const filtered: VoteAllocations = {};
	for (const [address, allocation] of Object.entries(voteAllocations)) {
		const status = statuses[address as Address] ?? 'nonexistent';
		if (isInitiativeStatusActive(status)) {
			filtered[address as Address] = allocation;
		}
	}
	return filtered;
}
