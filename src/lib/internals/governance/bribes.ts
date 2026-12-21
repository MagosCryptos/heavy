// The bribes an account has not yet claimed. Bribe initiatives pay out, per
// epoch, to the voters who allocated to them, pro rata by voting power at the
// epoch's end. Finding what an account can claim means scanning the completed
// epochs, reading each epoch's bribe and what has already been claimed from
// it, and sizing the account's share from its allocation history. The claim
// then names the epoch each allocation was last set at: the contract checks
// that predecessor against its own list, so the total's is confirmed there
// before it is named (`epochsWithNoTotal`).

import { erc20Abi, parseAbi } from 'viem';
import { readContracts } from '#lib/web3state/index.js';
import { BribeInitiative } from '#lib/internals/abi/index.js';
import type { Address, BribeToken, Initiative } from '#lib/types/index.js';
import { wagmiConfig } from '#lib/internals/web3/index.js';
import type { AllocationHistory, TotalAllocationRow, UserAllocationRow } from './readers.js';
import { EPOCH_DURATION, votingPower } from '#lib/internals/protocol/rules.js';

/** How many completed epochs back a scan looks; matches the reference frontend's window */
export const BRIBING_CHECK_EPOCH_LIMIT = 52;

export interface ClaimableBribe extends BribeToken {
	initiative: Address;
	initiativeName: string;
	epoch: bigint;
	boldAmount: bigint;
	tokenAmount: bigint;
	prevLQTYAllocationEpoch: bigint;
	prevTotalLQTYAllocationEpoch: bigint;
}

// What an initiative's own list holds for an epoch. The deployed initiatives
// answer with two values or with four (the list's neighbours too: four of the
// seven that take bribes answered two, 2026-12-20), and read as two both decode
const TOTAL_AT_EPOCH = parseAbi([
	'function totalLQTYAllocatedByEpoch(uint256 epoch) view returns (uint256 lqty, uint256 offset)'
]);

/** What a bribe token says it is; what it doesn't answer is left out */
export async function readBribeToken(address: Address | undefined): Promise<BribeToken> {
	if (!address) return { tokenDecimals: null };
	const [symbol, decimals] = await readContracts(wagmiConfig, {
		contracts: [
			{ abi: erc20Abi, address, functionName: 'symbol' },
			{ abi: erc20Abi, address, functionName: 'decimals' }
		],
		allowFailure: true
	});
	return {
		tokenAddress: address,
		tokenSymbol: symbol.result,
		tokenDecimals: decimals.result ?? null
	};
}

/** What a scan found: what the account can claim, and the initiatives whose bribes could not be read */
export interface BribeScan {
	claimable: ClaimableBribe[];
	unread: Initiative[];
}

/** An allocation as the history gives it: the votes and their offset, from `epoch` on */
export interface Allocation {
	epoch: number;
	voteLQTY: bigint;
	voteOffset: bigint;
}

/**
 * The completed epochs to scan, first to last, or null when none has
 * completed. Only completed epochs are claimable (the current one is still
 * open), and the scan reaches back at most BRIBING_CHECK_EPOCH_LIMIT of them
 * (never before epoch 1, as the count can't exceed the epochs completed).
 */
export function bribeScanWindow(currentEpoch: bigint): { start: number; end: number } | null {
	const completed = Number(currentEpoch) - 1;
	if (completed < 1) return null;
	const count = Math.min(completed, BRIBING_CHECK_EPOCH_LIMIT);
	return { start: completed - count + 1, end: completed };
}

/** What an initiative's bribe stands at for one epoch */
interface EpochBribe {
	epoch: number;
	/** The account has claimed it already */
	claimed: boolean;
	remainingBold: bigint;
	remainingToken: bigint;
	/** The voting power already paid out of it */
	claimedVotes: bigint;
}

/**
 * The account's share of one epoch's bribe, with the epochs the claim names,
 * or null when there is none: already claimed, nothing left to claim, no
 * vote "for" the initiative in force then, or a share that rounds to nothing.
 */
export function bribeClaim(inputs: {
	epoch: number;
	/** The epoch now, and when it began */
	currentEpoch: bigint;
	epochStart: bigint;
	bribe: EpochBribe;
	/** The account's allocations to this initiative, newest first */
	userHistory: Allocation[];
	/** The initiative's total allocations, newest first */
	totalHistory: Allocation[];
}): Pick<
	ClaimableBribe,
	'boldAmount' | 'tokenAmount' | 'prevLQTYAllocationEpoch' | 'prevTotalLQTYAllocationEpoch'
> | null {
	const { epoch, currentEpoch, epochStart, bribe } = inputs;
	if (bribe.claimed) return null;

	// The allocations in force at this epoch: histories are newest first, so
	// the first entry at or before it is the one
	const userAllocation = inputs.userHistory.find((a) => a.epoch <= epoch);
	const totalAllocation = inputs.totalHistory.find((a) => a.epoch <= epoch);

	// Skip if the user didn't have a "for" vote active at this epoch: none
	// at all, or one with no votes (below, that is no voting power)
	if (!userAllocation || !totalAllocation) return null;

	// The share is pro rata by voting power measured at the epoch's end:
	// userVp / (totalVp - alreadyClaimedVp)
	const epochEnd = epochStart - (currentEpoch - BigInt(epoch)) * EPOCH_DURATION + EPOCH_DURATION;
	const userVp = votingPower(userAllocation.voteLQTY, userAllocation.voteOffset, epochEnd);
	const totalVp = votingPower(totalAllocation.voteLQTY, totalAllocation.voteOffset, epochEnd);
	const remainingVp = totalVp - bribe.claimedVotes;
	if (remainingVp <= 0n || userVp <= 0n) return null;

	const userShare = userVp <= remainingVp ? userVp : remainingVp;
	const boldAmount = (bribe.remainingBold * userShare) / remainingVp;
	const tokenAmount = (bribe.remainingToken * userShare) / remainingVp;
	// Nothing left of the bribe, or a share that rounds to nothing
	if (boldAmount === 0n && tokenAmount === 0n) return null;

	return {
		boldAmount,
		tokenAmount,
		prevLQTYAllocationEpoch: BigInt(userAllocation.epoch),
		prevTotalLQTYAllocationEpoch: BigInt(totalAllocation.epoch)
	};
}

/**
 * Whether the account has claimed, and what is left of the bribe, for each
 * epoch of the window: one batched multicall, [claimedBribeAtEpoch,
 * bribeByEpoch] interleaved across the epochs. A failed read throws.
 */
export async function readEpochBribes(
	initiative: Address,
	account: Address,
	window: { start: number; end: number }
): Promise<EpochBribe[]> {
	const contracts = [];
	for (let epoch = window.start; epoch <= window.end; epoch++) {
		const e = BigInt(epoch);
		contracts.push({
			abi: BribeInitiative,
			address: initiative,
			functionName: 'claimedBribeAtEpoch' as const,
			args: [account, e] as const
		});
		contracts.push({
			abi: BribeInitiative,
			address: initiative,
			functionName: 'bribeByEpoch' as const,
			args: [e] as const
		});
	}
	const results = await readContracts(wagmiConfig, { allowFailure: false, contracts });

	const bribes: EpochBribe[] = [];
	for (let epoch = window.start; epoch <= window.end; epoch++) {
		const base = (epoch - window.start) * 2;
		const [remainingBold, remainingToken, claimedVotes] = results[base + 1] as [
			bigint,
			bigint,
			bigint
		];
		bribes.push({
			epoch,
			claimed: results[base] as boolean,
			remainingBold,
			remainingToken,
			claimedVotes
		});
	}
	return bribes;
}

/**
 * Which of these epochs the initiative's own list holds no total for. The
 * history has a row for every allocation, a veto's too, and the contract is
 * told of no veto (Governance calls the initiative's hook only for an
 * allocation without one): an epoch with nothing but vetoes has a row with
 * the votes as they were, and no item in the contract. A claim that names it
 * reverts (`total-lqty-allocation-zero`). A failed read throws.
 */
async function epochsWithNoTotal(initiative: Address, epochs: number[]): Promise<Set<number>> {
	const results = await readContracts(wagmiConfig, {
		allowFailure: false,
		contracts: epochs.map((epoch) => ({
			abi: TOTAL_AT_EPOCH,
			address: initiative,
			functionName: 'totalLQTYAllocatedByEpoch' as const,
			args: [BigInt(epoch)] as const
		}))
	});
	const absent = new Set<number>();
	for (const [index, epoch] of epochs.entries()) {
		const total = results[index];
		if (!total) throw new Error(`No answer for the total allocation at epoch ${epoch}`);
		if (total[0] === 0n) absent.add(epoch);
	}
	return absent;
}

/**
 * What the account can claim, initiative by initiative. Null when the scan
 * was aborted, which leaves what it had read to nobody. A history that could
 * not be read throws. An initiative whose contract could not be read is named
 * (`unread`) and the scan goes on: whatever answers `bribeToken()` is listed
 * as taking bribes, so one contract that reverts, or answers in another
 * shape, would otherwise take every other initiative's bribes off the page
 * for good. With none readable the scan throws: that is the node's failure.
 */
export async function scanClaimableBribes(scan: {
	account: Address;
	/** The bribe initiatives: the ones the history says the account ever voted for are read, since a bribe voted for in a past epoch and since reset to 0 is still owed */
	initiatives: Initiative[];
	epoch: bigint;
	epochStart: bigint;
	readUserHistory: (account: Address) => Promise<AllocationHistory<UserAllocationRow>>;
	readTotalHistory: (initiative: Address) => Promise<AllocationHistory<TotalAllocationRow>>;
	/** A newer scan has begun: stop reading */
	signal: AbortSignal;
}): Promise<BribeScan | null> {
	const { account, signal } = scan;
	const window = bribeScanWindow(scan.epoch);
	if (!window || scan.initiatives.length === 0) return { claimable: [], unread: [] };

	// The on-chain claim requires, for each claimed epoch, the exact epoch at
	// which the user's (and the total) allocation was last set at or before
	// that epoch: the "predecessor" allocation epoch. Read it from allocation
	// history (newest-first) rather than guessing epoch - 1.
	const userHistory = await scan.readUserHistory(account);
	if (signal.aborted) return null;

	// An initiative the account never voted for owes it nothing
	const votedFor = await Promise.all(
		scan.initiatives.flatMap((initiative) => {
			const userAllocs = userHistory.rows
				.filter((a) => a.initiative.toLowerCase() === initiative.address.toLowerCase())
				.sort((a, b) => b.epoch - a.epoch);
			if (!userAllocs.some((a) => a.voteLQTY > 0n)) return [];
			return Promise.all([
				scan.readTotalHistory(initiative.address),
				readBribeToken(initiative.bribeToken)
			]).then(([totalHistory, token]) => ({ initiative, userAllocs, totalHistory, token }));
		})
	);
	if (signal.aborted) return null;

	const claimable: ClaimableBribe[] = [];
	const unread: Initiative[] = [];
	let failure: unknown;

	// Check past epochs for each of them
	for (const { initiative, userAllocs, totalHistory, token } of votedFor) {
		// Past the last epoch a history covers, its newest row may not be the
		// predecessor the contract asks for
		const end = Math.min(
			window.end,
			userHistory.upTo ?? window.end,
			totalHistory.upTo ?? window.end
		);

		try {
			const bribes = await readEpochBribes(initiative.address, account, {
				start: window.start,
				end
			});
			if (signal.aborted) return null;

			// Each claim names a total the contract holds: a row it holds none for
			// is left out, and the claims are sized again from the rows before it
			// (a veto's row carries the votes of the one before, so the amounts
			// stay), until every total named is one the contract confirmed
			let totals = totalHistory.rows.toSorted((a, b) => b.epoch - a.epoch);
			const held = new Set<number>();
			for (;;) {
				const claims = bribes.flatMap((bribe) => {
					const claim = bribeClaim({
						epoch: bribe.epoch,
						currentEpoch: scan.epoch,
						epochStart: scan.epochStart,
						bribe,
						userHistory: userAllocs,
						totalHistory: totals
					});
					return claim ? [{ epoch: BigInt(bribe.epoch), ...claim }] : [];
				});
				const named = [
					...new Set(claims.map((claim) => Number(claim.prevTotalLQTYAllocationEpoch)))
				].filter((epoch) => !held.has(epoch));
				const absent =
					named.length > 0 ? await epochsWithNoTotal(initiative.address, named) : new Set<number>();
				if (signal.aborted) return null;

				if (absent.size === 0) {
					for (const claim of claims) {
						claimable.push({
							initiative: initiative.address,
							initiativeName: initiative.name,
							...claim,
							...token
						});
					}
					break;
				}
				for (const epoch of named) if (!absent.has(epoch)) held.add(epoch);
				totals = totals.filter((row) => !absent.has(row.epoch));
			}
		} catch (error) {
			if (signal.aborted) return null;
			unread.push(initiative);
			failure ??= error;
		}
	}

	if (unread.length > 0 && unread.length === votedFor.length) throw failure;
	return { claimable, unread };
}
