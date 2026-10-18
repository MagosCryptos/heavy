// Shared initiative-status helpers
//
// Single source of truth for mapping the Governance contract's numeric
// initiative state and deciding what an initiative's status allows: new
// vote allocations may only go to active initiatives, while votes on
// inactive ones must be reset (never re-submitted).

import type {
	Address,
	GovernancePeriod,
	InitiativeStatus,
	Vote,
	VoteAllocations
} from '#lib/types/index.js';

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

/** Seconds in an epoch: 7 days */
export const EPOCH_DURATION = 604_800n;

/** Seconds into an epoch after which upvotes are refused: 6 of its 7 days */
export const EPOCH_VOTING_CUTOFF = 518_400n;

/**
 * The epoch's period at `nowSec`: voting for its first 6 days, then the
 * cutoff, as Governance checks it (`secondsWithinEpoch() > EPOCH_VOTING_CUTOFF`).
 * It comes from the clock, not a fetch: a period read once kept a page left
 * open across day 6 in voting, with the cutoff guard off.
 */
export function governancePeriodAt(epochStart: bigint, nowSec: number): GovernancePeriod {
	return BigInt(nowSec) - epochStart > EPOCH_VOTING_CUTOFF ? 'cutoff' : 'voting';
}

/**
 * During the governance voting cutoff period the protocol forbids CREATING or
 * INCREASING an upvote ("for"); only downvotes (vetoes) and reductions of an
 * existing upvote remain allowed. The "For" button must therefore be disabled
 * during cutoff unless the user already holds a "for" allocation on this
 * initiative (which they may only reduce or clear).
 */
export function cutoffForButtonDisabled(isCutoff: boolean, currentVote: Vote | null): boolean {
	return isCutoff && currentVote !== 'for';
}

/**
 * True when a proposed allocation is an illegal upvote during cutoff — i.e. a
 * new "for" vote, or an increase of an existing "for" vote above its current
 * on-chain share. Shares are in basis points of the user's stake (0..10000),
 * as integers. Vetoes and upvote reductions (proposedShare <= current
 * for-share) are always legal.
 */
export function isCutoffIllegalUpvote(
	current: { vote: Vote | null; share: number } | undefined,
	proposedVote: Vote | null,
	proposedShare: number
): boolean {
	if (proposedVote !== 'for') return false;
	const currentForShare = current?.vote === 'for' ? current.share : 0;
	return proposedShare > currentForShare;
}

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
