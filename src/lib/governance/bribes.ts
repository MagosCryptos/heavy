// The bribes an account has not yet claimed. Bribe initiatives pay out, per
// epoch, to the voters who allocated to them, pro rata by voting power at the
// epoch's end. Finding what an account can claim means scanning the completed
// epochs, reading each epoch's bribe and what has already been claimed from
// it, and sizing the account's share from its allocation history. The claim
// then names the epoch each allocation was last set at: the contract checks
// that predecessor.

import { readContracts } from '@wagmi/core';
import { BribeInitiative } from '#lib/abi/index.js';
import type { Address, Initiative } from '#lib/types/index.js';
import { wagmiConfig } from '#lib/web3/index.js';
import type { TotalAllocationRow, UserAllocationRow } from './readers.js';
import { EPOCH_DURATION } from './status.js';
import { votingPower } from './userState.js';

/** How many completed epochs back a scan looks; matches the reference frontend's window */
export const BRIBING_CHECK_EPOCH_LIMIT = 52;

export interface ClaimableBribe {
	initiative: Address;
	initiativeName: string;
	epoch: bigint;
	boldAmount: bigint;
	tokenAmount: bigint;
	tokenSymbol?: string | undefined;
	tokenAddress?: Address | undefined;
	prevLQTYAllocationEpoch: bigint;
	prevTotalLQTYAllocationEpoch: bigint;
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
export interface EpochBribe {
	epoch: number;
	/** The account has claimed it already */
	claimed: boolean;
	remainingBold: bigint;
	remainingToken: bigint;
	/** The voting power already paid out of it */
	claimedVotes: bigint;
}

export interface BribeClaimInputs {
	epoch: number;
	/** The epoch now, and when it began */
	currentEpoch: bigint;
	epochStart: bigint;
	bribe: EpochBribe;
	/** The account's allocations to this initiative, newest first */
	userHistory: Allocation[];
	/** The initiative's total allocations, newest first */
	totalHistory: Allocation[];
}

/**
 * The account's share of one epoch's bribe, with the epochs the claim names,
 * or null when there is none: already claimed, nothing left to claim, no
 * vote "for" the initiative in force then, or a share that rounds to nothing.
 */
export function bribeClaim(
	inputs: BribeClaimInputs
): Pick<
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

export interface BribeScan {
	account: Address;
	/** The bribe initiatives, not just the ones currently voted for: a bribe voted for in a past epoch and since reset to 0 is still owed */
	initiatives: Initiative[];
	epoch: bigint;
	epochStart: bigint;
	readUserHistory: (account: Address) => Promise<UserAllocationRow[]>;
	readTotalHistory: (initiative: Address) => Promise<TotalAllocationRow[]>;
	/** The symbol of an initiative's bribe token, when it is known */
	tokenSymbolOf: (initiative: Address) => string | undefined;
	/** A newer scan has begun: stop reading */
	signal: AbortSignal;
}

/**
 * What the account can claim, initiative by initiative. Null when the scan
 * was aborted, which leaves what it had read to nobody; a failed read throws.
 */
export async function scanClaimableBribes(scan: BribeScan): Promise<ClaimableBribe[] | null> {
	const { account, signal } = scan;
	const window = bribeScanWindow(scan.epoch);
	if (!window || scan.initiatives.length === 0) return [];

	// The on-chain claim requires, for each claimed epoch, the exact epoch at
	// which the user's (and the total) allocation was last set at or before
	// that epoch: the "predecessor" allocation epoch. Read it from allocation
	// history (newest-first) rather than guessing epoch - 1.
	const userHistory = (await scan.readUserHistory(account)).sort((a, b) => b.epoch - a.epoch);
	if (signal.aborted) return null;

	const claimable: ClaimableBribe[] = [];

	// Check past epochs for each bribe initiative
	for (const initiative of scan.initiatives) {
		const userAllocs = userHistory.filter(
			(a) => a.initiative.toLowerCase() === initiative.address.toLowerCase()
		);
		const totalAllocs = (await scan.readTotalHistory(initiative.address)).sort(
			(a, b) => b.epoch - a.epoch
		);
		if (signal.aborted) return null;

		const bribes = await readEpochBribes(initiative.address, account, window);
		if (signal.aborted) return null;

		for (const bribe of bribes) {
			const claim = bribeClaim({
				epoch: bribe.epoch,
				currentEpoch: scan.epoch,
				epochStart: scan.epochStart,
				bribe,
				userHistory: userAllocs,
				totalHistory: totalAllocs
			});
			if (!claim) continue;

			claimable.push({
				initiative: initiative.address,
				initiativeName: initiative.name,
				epoch: BigInt(bribe.epoch),
				...claim,
				tokenSymbol: scan.tokenSymbolOf(initiative.address),
				tokenAddress: initiative.bribeToken
			});
		}
	}

	return claimable;
}
