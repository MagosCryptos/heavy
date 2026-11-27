// What TroveManager says of each branch as a whole. The safety-mode store
// (collateral, debt and CCR, for the TCR) and the protocol stats (trove count
// and debt) each read their own few of these on their own timers; both take
// them from here instead, so two reads that overlap in time are one multicall,
// and the two show the same debt for the same branch.

import { readContracts } from '@wagmi/core';
import type { BranchId } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract } from '#lib/internals/web3/index.js';
import { BRANCHES } from '#lib/internals/web3/env.js';
import { queryClient } from '#lib/utils/reactive/cachedResource.svelte.js';
import { beforeInvalidate } from '#lib/utils/reactive/invalidation.js';

/** A figure whose read failed is null: unknown, not zero */
interface BranchFigures {
	/** TroveManager.getEntireBranchColl */
	coll: bigint | null;
	/** TroveManager.getEntireBranchDebt, interest accrued to now */
	debt: bigint | null;
	/** TroveManager.CCR */
	ccr: bigint | null;
	/** TroveManager.getTroveIdsCount */
	troveCount: bigint | null;
}

const FUNCTIONS = [
	'getEntireBranchColl',
	'getEntireBranchDebt',
	'CCR',
	'getTroveIdsCount'
] as const;

async function readFigures(): Promise<Record<BranchId, BranchFigures>> {
	const results = await readContracts(wagmiConfig, {
		contracts: BRANCHES.flatMap((branch) => {
			const troveManager = getBranchContract(branch.id, 'TroveManager');
			return FUNCTIONS.map((functionName) => ({
				...troveManager,
				functionName,
				args: [] as const
			}));
		}),
		allowFailure: true
	});

	const figures = {} as Record<BranchId, BranchFigures>;
	for (const [index, branch] of BRANCHES.entries()) {
		const [coll, debt, ccr, troveCount] = FUNCTIONS.map((_name, offset) => {
			const result = results[index * FUNCTIONS.length + offset];
			return result?.status === 'success' ? (result.result as bigint) : null;
		});
		figures[branch.id] = { coll: coll!, debt: debt!, ccr: ccr!, troveCount: troveCount! };
	}
	return figures;
}

/**
 * Every branch's figures, one multicall. A caller that asks while a read is
 * in progress shares it; once it has landed, the next caller reads again, so
 * a read is never older than the ask that started it.
 */
export function readBranchFigures(): Promise<Record<BranchId, BranchFigures>> {
	return queryClient.fetchQuery({
		queryKey: ['branchFigures'],
		queryFn: readFigures,
		staleTime: 0
	});
}

// A read in progress when a transaction lands began before it, and a refresh
// that joined it would be handed the figures from before
beforeInvalidate('branches', () => queryClient.removeQueries({ queryKey: ['branchFigures'] }));
