// The vote page's form: the allocations being edited, the rows they make, and
// whether they can be cast. The panel kept all of it among its markup. Create
// it while the panel initialises, as the effects inside need.

import { untrack } from 'svelte';
import type {
	Address,
	InitiativeAllocation,
	InitiativeStatus,
	Vote,
	VoteAllocations
} from '#lib/types/index.js';
import { governance, wallet } from '#lib/state/index.js';
import {
	INITIATIVE_STATUS_LABELS,
	cutoffForButtonDisabled,
	isCutoffIllegalUpvote,
	isInitiativeStatusActive
} from '#lib/internals/protocol/rules.js';

/** The whole stake, in basis points: integers add up exactly, where percentages as floats made a 14/55/31 split come to 100.00000000000001 */
export const FULL_STAKE_BPS = 10_000;

/** An amount of the stake in basis points, rounded down */
function toBps(amount: bigint, staked: bigint): number {
	return staked > 0n ? Number((amount * 10_000n) / staked) : 0;
}

/** Why an initiative takes no votes now, in words, or null while it takes them */
function takesNoVotesLabel(status: InitiativeStatus | undefined): string | null {
	if (status === undefined) return 'Status unknown';
	return isInitiativeStatusActive(status) ? null : INITIATIVE_STATUS_LABELS[status];
}

export class VotingForm {
	/** The allocations as edited, keyed by initiative */
	allocations = $state<VoteAllocations>({});

	// Once the user starts editing, stop re-seeding from userState so a
	// background governance.refresh() can't wipe in-progress allocations.
	// Cleared after a submit/reset so the next load reflects fresh on-chain state.
	#userEdited = $state(false);

	/** `onAccountSwitch` runs when the connected account changes, with the edits already dropped */
	constructor(onAccountSwitch: () => void) {
		// What was edited belongs to the account it was edited as. The next one's
		// own votes seed the form once they arrive (the state object drops the previous
		// account's stake at once); an edit kept across the switch would be sized
		// from the new account's stake.
		let editedAs = wallet.address?.toLowerCase();
		$effect(() => {
			const account = wallet.address?.toLowerCase();
			untrack(() => {
				if (account === editedAs) return;
				editedAs = account;
				this.allocations = {};
				this.#userEdited = false;
				onAccountSwitch();
			});
		});

		// Initialize allocations from user's current state (until the user edits)
		$effect(() => {
			if (!this.#userEdited && governance.userState?.allocations) {
				const newAllocations: VoteAllocations = {};
				// Guard against a 0 stake (BigInt division by zero throws and would
				// break the reactive graph) — e.g. an unstake that hasn't cleared
				// its allocations yet.
				const staked = governance.userState.stakedLQTY;

				for (const allocation of governance.userState.allocations) {
					if (allocation.voteLQTY > 0n) {
						newAllocations[allocation.initiative] = {
							vote: 'for',
							value: allocation.voteLQTY,
							basisPoints: toBps(allocation.voteLQTY, staked)
						};
					} else if (allocation.vetoLQTY > 0n) {
						newAllocations[allocation.initiative] = {
							vote: 'against',
							value: allocation.vetoLQTY,
							basisPoints: toBps(allocation.vetoLQTY, staked)
						};
					}
				}

				this.allocations = newAllocations;
			}
		});
	}

	/** Cutoff period: the protocol only forbids new/increased upvotes; downvotes and upvote reductions stay legal */
	isCutoff = $derived(governance.period === 'cutoff');

	/** Nothing is allocated */
	isEmpty = $derived(Object.keys(this.allocations).length === 0);

	/**
	 * The initiatives' statuses are unread, so which of them take votes is not
	 * known, and nothing is cast until it is
	 */
	statusesUnread = $derived(
		governance.initiatives.some(({ address }) => !(address in governance.initiativeStates))
	);

	/**
	 * Whether an initiative takes votes, as far as is known: while the statuses
	 * are unread each may. Taken for ones that don't, they left an account's
	 * votes out of its total and offered to withdraw them all.
	 */
	#mayTakeVotes(initiative: Address): boolean {
		const state = governance.initiativeStates[initiative];
		return state ? isInitiativeStatusActive(state.status) : this.statusesUnread;
	}

	// Allocations that can actually be submitted: votes on inactive
	// initiatives revert on-chain and are dropped from the vote args (their
	// reset is handled by the flow's on-chain candidate recomputation)
	submittable = $derived(
		Object.fromEntries(
			Object.entries(this.allocations).filter(([address]) => this.#mayTakeVotes(address as Address))
		) as VoteAllocations
	);

	// Total over the SUBMITTABLE set only. Inactive allocations are cleared
	// on-chain by the flow, so they must not count against the 100% cap
	// (otherwise "Cast Votes" is wrongly disabled) nor trigger the over-100 warning.
	totalBps = $derived(
		Object.values(this.submittable).reduce((sum, v) => sum + (v?.basisPoints ?? 0), 0)
	);

	// Current on-chain allocations as { vote, share in basis points }, keyed by initiative.
	#onchain = $derived.by(() => {
		const byInitiative: Record<Address, { vote: Vote; share: number }> = {};
		const staked = governance.userState?.stakedLQTY ?? 0n;
		if (staked === 0n) return byInitiative; // guard BigInt division by zero
		for (const a of governance.userState?.allocations ?? []) {
			if (a.voteLQTY > 0n) {
				byInitiative[a.initiative] = { vote: 'for', share: toBps(a.voteLQTY, staked) };
			} else if (a.vetoLQTY > 0n) {
				byInitiative[a.initiative] = { vote: 'against', share: toBps(a.vetoLQTY, staked) };
			}
		}
		return byInitiative;
	});

	/**
	 * The rows to show: inactive initiatives are hidden unless the user has an
	 * allocation on them (kept visible so the votes can be cleared). Sorted
	 * allocated-first, then active-first.
	 */
	rows = $derived.by(() => {
		const rows = governance
			.getInitiativesWithData()
			.filter(({ address }) => this.#mayTakeVotes(address) || this.allocations[address]);
		rows.sort((a, b) => {
			const aAllocated = this.allocations[a.address] ? 1 : 0;
			const bAllocated = this.allocations[b.address] ? 1 : 0;
			if (aAllocated !== bAllocated) return bAllocated - aAllocated;
			return Number(this.#mayTakeVotes(b.address)) - Number(this.#mayTakeVotes(a.address));
		});

		return rows.map((initiative) => {
			const edited = this.allocations[initiative.address];
			const current = this.#onchain[initiative.address];
			return {
				initiative,
				userVote: edited?.vote ?? null,
				userAllocationPercent: Math.round((edited?.basisPoints ?? 0) / 100),
				inactiveLabel: takesNoVotesLabel(initiative.state?.status),
				forDisabled: cutoffForButtonDisabled(this.isCutoff, current?.vote ?? null),
				cutoffError:
					this.isCutoff &&
					isCutoffIllegalUpvote(current, edited?.vote ?? null, edited?.basisPoints ?? 0)
			};
		});
	});

	// Any submittable allocation that is an illegal cutoff upvote blocks submit
	#hasCutoffError = $derived(
		this.isCutoff &&
			Object.entries(this.submittable).some(([address, allocation]) =>
				isCutoffIllegalUpvote(
					this.#onchain[address as Address],
					allocation.vote,
					allocation.basisPoints
				)
			)
	);

	// Clearing every allocation is itself a valid submission: allocateLQTY is
	// called with the on-chain initiatives to reset and no new votes, which
	// withdraws the user's voting power. Requiring a non-empty allocation set
	// made "Reset Votes" a dead end — it emptied the form and then disabled the
	// only button that could push that reset on-chain.
	#hasOnchainAllocations = $derived(
		(governance.userState?.allocations ?? []).some((a) => a.voteLQTY > 0n || a.vetoLQTY > 0n)
	);

	// Rows that allocate something. A row left at 0% is dropped from the vote
	// args, so it must not count as something to submit.
	#nonZeroCount = $derived(
		Object.values(this.submittable).filter((a) => a?.vote && a.basisPoints > 0).length
	);

	/** The submission withdraws every vote */
	isResettingAll = $derived(this.#nonZeroCount === 0 && this.#hasOnchainAllocations);

	/** The votes as edited can be sent, as far as the page knows what the contract takes */
	canSubmit = $derived(
		wallet.isConnected &&
			governance.userState &&
			governance.userState.stakedLQTY > 0n &&
			!this.statusesUnread &&
			!this.#hasCutoffError &&
			this.totalBps <= FULL_STAKE_BPS &&
			(this.#nonZeroCount > 0 || this.isResettingAll)
	);

	/** The user set an initiative's vote, or cleared it with `null` */
	change(initiative: Address, vote: Vote | null, percent: number) {
		this.#userEdited = true;
		if (vote === null) {
			const { [initiative]: _, ...rest } = this.allocations;
			this.allocations = rest;
		} else {
			this.allocations = {
				...this.allocations,
				[initiative]: {
					vote,
					value: 0n, // Will be calculated on submit
					basisPoints: Math.round(percent * 100)
				}
			};
		}
	}

	/** Clear every allocation, and stay cleared: don't let the seed effect repopulate */
	reset() {
		this.allocations = {};
		this.#userEdited = true;
	}

	/** Take the on-chain votes as the form again, once they have been read anew */
	reseed() {
		this.#userEdited = false;
	}

	/**
	 * The allocations to submit, over `stakedLQTY`. Each initiative gets exactly
	 * its own chosen share of the stake. Flooring keeps the summed allocation at
	 * or below the stake (a few wei of dust may go unallocated, which is
	 * harmless). Partial allocations (total < 100%) must NOT dump the
	 * unallocated remainder onto the last initiative.
	 */
	allocationsFor(stakedLQTY: bigint): InitiativeAllocation[] {
		const allocations: InitiativeAllocation[] = [];
		for (const [address, allocation] of Object.entries(this.submittable)) {
			if (!allocation?.vote) continue;
			allocations.push({
				initiative: address as Address,
				vote: allocation.vote,
				amount: (stakedLQTY * BigInt(allocation.basisPoints)) / BigInt(FULL_STAKE_BPS)
			});
		}
		return allocations;
	}
}
