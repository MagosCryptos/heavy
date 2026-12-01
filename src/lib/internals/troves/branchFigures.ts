// What the chain says of each branch as a whole. The safety-mode state object
// (collateral, debt and CCR, for the TCR), the protocol stats (active troves
// and debt) and the pools each read their own few of these on their own
// timers; all take them from here, and the web3state layer answers each call once
// a block, so reads that fall in one block are one multicall, and the three
// show the same debt for the same branch.

import type { BranchId } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract } from '#lib/internals/web3/index.js';
import { BRANCHES } from '#lib/internals/web3/env.js';
import { readContracts } from '#lib/web3state/index.js';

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

/**
 * Every branch's figures, one multicall, which the three state objects that read
 * them share: each call is answered once a block, whoever makes it. A figure
 * whose read failed is null.
 */
export async function readBranchFigures(): Promise<Record<BranchId, BranchFigures>> {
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
