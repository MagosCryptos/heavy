// The troves of a shut-down branch that an urgent redemption can take BOLD
// from, read from the chain.

import { readContract, readContracts } from '#lib/web3state/index.js';
import { wagmiConfig, getBranchContract, getProtocolContract } from '#lib/internals/web3/index.js';
import type { BranchId } from '#lib/types/index.js';
import type { RedeemableTrove } from '#lib/internals/protocol/rules.js';

/**
 * Troves MultiTroveGetter is asked for in one call: it reads each on chain, so
 * a call is bounded by gas. 200 is what the reference frontend asks for in
 * all; here it is the size of a page.
 */
const REDEEMABLE_TROVES_PAGE_SIZE = 200;

/**
 * Every trove of a branch an urgent redemption can take BOLD from.
 *
 * MultiTroveGetter lists the troves in SortedTroves, and a page of it is
 * bounded, so the whole list is read a page at a time. A zombie trove (one a
 * redemption left under the minimum debt) is not in SortedTroves, though
 * `urgentRedemption` accepts it as long as it still owes something, so the
 * troves TroveManager holds that the list lacks are read as well. Those are
 * zombies, or a trove opened between the two reads: either is redeemable.
 * On mainnet on 2026-10-19, 45 troves were zombies, all with no debt left,
 * which `urgentRedemption` skips and this leaves out.
 */
export async function fetchRedeemableTroves(
	branchId: BranchId,
	pageSize = REDEEMABLE_TROVES_PAGE_SIZE
): Promise<RedeemableTrove[]> {
	const troveManager = getBranchContract(branchId, 'TroveManager');
	const multiTroveGetter = getProtocolContract('MultiTroveGetter');

	// Every trove the branch has is in this count, listed or not, so it bounds
	// the paging, and says whether any trove is missing from the list
	const total = Number(
		await readContract(wagmiConfig, { ...troveManager, functionName: 'getTroveIdsCount' })
	);

	// From the tail, the lowest interest rate first. A negative start index
	// counts from the tail: -1 is the tail itself, -(n + 1) the n-th trove from it
	const listed = [];
	for (let offset = 0; offset < total; offset += pageSize) {
		const page = await readContract(wagmiConfig, {
			...multiTroveGetter,
			functionName: 'getMultipleSortedTroves',
			args: [BigInt(branchId), -BigInt(offset) - 1n, BigInt(pageSize)]
		});
		listed.push(...page);
		if (page.length < pageSize) break;
	}

	const troves = listed.map((t) => ({
		troveId: t.id,
		debt: t.entireDebt,
		coll: t.entireColl,
		interestRate: t.annualInterestRate
	}));
	if (listed.length < total) {
		troves.push(...(await readUnlistedTroves(branchId, total, new Set(listed.map((t) => t.id)))));
	}

	return troves.filter((t) => t.debt > 0n);
}

/** The troves among the branch's `total` that `listed` (SortedTroves' ids) lacks */
async function readUnlistedTroves(
	branchId: BranchId,
	total: number,
	listed: ReadonlySet<bigint>
): Promise<RedeemableTrove[]> {
	const troveManager = getBranchContract(branchId, 'TroveManager');

	const ids = await readContracts(wagmiConfig, {
		allowFailure: false,
		contracts: Array.from({ length: total }, (_, index) => ({
			...troveManager,
			functionName: 'getTroveFromTroveIdsArray' as const,
			args: [BigInt(index)] as const
		}))
	});
	const unlisted = ids.filter((id) => !listed.has(id));
	if (unlisted.length === 0) return [];

	const data = await readContracts(wagmiConfig, {
		allowFailure: false,
		contracts: unlisted.map((id) => ({
			...troveManager,
			functionName: 'getLatestTroveData' as const,
			args: [id] as const
		}))
	});
	return unlisted.map((troveId, index) => ({
		troveId,
		debt: data[index]!.entireDebt,
		coll: data[index]!.entireColl,
		interestRate: data[index]!.annualInterestRate
	}));
}
