// What the chain says of each branch as a whole. The safety-mode store
// (collateral, debt and CCR, for the TCR) and the protocol stats (active
// troves and debt) each read their own few of these on their own timers; both
// take them from here instead, so two reads that overlap in time are one
// multicall, and the two show the same debt for the same branch.

import { readContracts } from '@wagmi/core';
import type { BranchId } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract } from '#lib/internals/web3/index.js';
import { BRANCHES } from '#lib/internals/web3/env.js';
import { Web3Query } from '#lib/query/index.js';

/** A figure whose read failed is null: unknown, not zero */
interface BranchFigures {
	/** TroveManager.getEntireBranchColl */
	coll: bigint | null;
	/** TroveManager.getEntireBranchDebt, interest accrued to now */
	debt: bigint | null;
	/** TroveManager.CCR */
	ccr: bigint | null;
	/**
	 * SortedTroves.getSize: the troves whose status is active. A redemption
	 * that leaves a trove a zombie takes it out of the list, and one topped
	 * back up is put back in; TroveManager.getTroveIdsCount counts the zombies
	 * too (188 ids against 134 active on 2026-11-27).
	 */
	activeTroves: bigint | null;
}

const TROVE_MANAGER_READS = ['getEntireBranchColl', 'getEntireBranchDebt', 'CCR'] as const;
// The TroveManager reads, then SortedTroves.getSize
const READS_PER_BRANCH = TROVE_MANAGER_READS.length + 1;

async function readFigures(): Promise<Record<BranchId, BranchFigures>> {
	const results = await readContracts(wagmiConfig, {
		contracts: BRANCHES.flatMap((branch) => {
			const troveManager = getBranchContract(branch.id, 'TroveManager');
			const sortedTroves = getBranchContract(branch.id, 'SortedTroves');
			return [
				...TROVE_MANAGER_READS.map((functionName) => ({
					...troveManager,
					functionName,
					args: [] as const
				})),
				{ ...sortedTroves, functionName: 'getSize' as const, args: [] as const }
			];
		}),
		allowFailure: true
	});

	const figures = {} as Record<BranchId, BranchFigures>;
	for (const [index, branch] of BRANCHES.entries()) {
		// A read that failed, or is missing from the batch, is unknown
		const read = (offset: number) => {
			const result = results[index * READS_PER_BRANCH + offset];
			return result?.status === 'success' ? (result.result as bigint) : null;
		};
		figures[branch.id] = { coll: read(0), debt: read(1), ccr: read(2), activeTroves: read(3) };
	}
	return figures;
}

// The one value every caller shares: a refresh joins a read in progress that
// began after the latest transaction landed, and replaces any other
const figures = new Web3Query({
	label: 'read the branch figures',
	key: ['branchFigures'],
	read: readFigures
});

/**
 * Every branch's figures, one multicall. A caller that asks while a read is
 * in progress shares it, unless it began before the latest transaction
 * landed; once it has landed, the next caller reads again, so a read is never
 * older than the ask that started it.
 */
export async function readBranchFigures(): Promise<Record<BranchId, BranchFigures>> {
	await figures.refresh();
	const read = figures.current;
	if (figures.error || read === null)
		throw figures.error ?? new Error('Failed to read the branch figures');
	return read;
}
