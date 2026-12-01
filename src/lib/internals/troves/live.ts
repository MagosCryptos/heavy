// A trove's live state, read from the chain, laid over the subgraph's record
// of it. Shared by the troves state object (the connected account) and
// readAccountTroves (any account).

import { troveBranch, type Trove } from '#lib/internals/graphql/index.js';
import {
	getLatestTroveData,
	getTroveBatchManager,
	getTroveStatus,
	TROVE_STATUS_CLOSED_BY_OWNER,
	TROVE_STATUS_CLOSED_BY_LIQUIDATION,
	TROVE_STATUS_ZOMBIE,
	type LatestTroveData
} from '#lib/internals/troves/troveData.js';
import { BRANCHES, toBranchId } from '#lib/internals/web3/env.js';
import type { BranchId, Loan, TroveStatus } from '#lib/types/index.js';
import type { OwnerTrove, OwnerTroves } from './chainIndex.js';

// Collateral symbols by branch, for formatting
const COLLATERAL_SYMBOLS = BRANCHES.map((branch) => branch.symbol);

export const liveKey = (collIndex: number, troveId: string) => `${collIndex}:${troveId}`;

// The subgraph writes a trove id as minimal hex
export const troveIdHex = (troveId: bigint) => `0x${troveId.toString(16)}`;

export interface LiveRead {
	branchId: BranchId;
	troveId: string;
	key: string;
	data: LatestTroveData;
	status: number;
	batchManager: string | null;
}

/** What the chain said about one trove at a read that landed */
export interface ChainRead {
	/**
	 * The subgraph indexes events, so its debt and deposit are whatever they
	 * were at the last operation on the trove. Interest keeps accruing with no
	 * event, and a liquidation elsewhere on the branch redistributes onto it
	 * silently: the indexed figures drift below the real position and
	 * understate risk. TroveManager.getLatestTroveData is what it holds now.
	 */
	data: LatestTroveData;
	/**
	 * From a different call (getTroveStatus) than `data`. A trove not read
	 * has no ChainRead at all, so "unknown" is never taken for "not a zombie".
	 */
	zombie: boolean;
	/**
	 * The status the subgraph will give the trove once it indexes the close,
	 * when the chain reports it closed. Until then the subgraph lists it as
	 * active, and the loan page went on offering to adjust it.
	 */
	closed: TroveStatus | null;
	/**
	 * null: manages its own rate. The subgraph indexes batch membership from
	 * events and keeps the old answer after a join or removal until it catches
	 * up, and the rate form picks its submit path from it.
	 */
	batchManager: string | null;
}

/** What the chain says about each trove read, keyed by liveKey */
export interface LiveState {
	/**
	 * Each trove's last read that landed. A trove whose latest read failed
	 * keeps its earlier one, closer to the chain than the subgraph's.
	 */
	reads: Record<string, ChainRead>;
	/** Troves whose latest read failed: their `reads` entry is older, or absent */
	failed: Record<string, boolean>;
}

export function chainRead(read: LiveRead): ChainRead {
	return {
		data: read.data,
		zombie: read.status === TROVE_STATUS_ZOMBIE,
		closed:
			read.status === TROVE_STATUS_CLOSED_BY_OWNER
				? 'closed'
				: read.status === TROVE_STATUS_CLOSED_BY_LIQUIDATION
					? 'liquidated'
					: null,
		batchManager: read.batchManager
	};
}

/**
 * The live figures, status and batch manager of each trove. Settled, not
 * all-or-nothing: one unreadable trove must not blank the live figures for
 * every other loan the account holds.
 */
export function readLive(
	targets: { branchId: BranchId; troveId: string }[]
): Promise<PromiseSettledResult<LiveRead>[]> {
	return Promise.allSettled(
		targets.map(async (t) => {
			const [data, status, batchManager] = await Promise.all([
				getLatestTroveData(t.branchId, BigInt(t.troveId)),
				getTroveStatus(t.branchId, BigInt(t.troveId)),
				getTroveBatchManager(t.branchId, BigInt(t.troveId))
			]);
			return { ...t, key: liveKey(t.branchId, t.troveId), data, status, batchManager };
		})
	);
}

/**
 * The reads that landed, as a LiveState, and how many failed. `targets` are
 * what was read, in the order of `results`: a failed read names no trove,
 * so the trove it was for is taken from its place in the list.
 */
export function liveState(
	results: PromiseSettledResult<LiveRead>[],
	targets: { branchId: BranchId; troveId: string }[]
): LiveState & { failures: number } {
	const state: LiveState = { reads: {}, failed: {} };
	let failures = 0;
	for (const [i, result] of results.entries()) {
		if (result.status === 'fulfilled') {
			state.reads[result.value.key] = chainRead(result.value);
		} else {
			failures++;
			const target = targets[i];
			if (target) state.failed[liveKey(target.branchId, target.troveId)] = true;
		}
	}
	return { ...state, failures };
}

/**
 * The rows on a branch this deployment has. A row on another can only come
 * from a subgraph that isn't this deployment's, and can't be acted on, so it
 * is left out (and logged) rather than shown as a loan that fails when
 * opened.
 */
export function knownBranchTroves(rows: Trove[]): Trove[] {
	return rows.filter((row) => {
		if (toBranchId(row.collateral.collIndex) !== null) return true;
		console.error(
			`Left out trove ${row.id}: collateral index ${row.collateral.collIndex} is not a branch of this deployment`
		);
		return false;
	});
}

/**
 * A trove as the subgraph records it, with what the chain says laid over
 * it. A trove the chain hasn't been read for keeps its indexed figures, and
 * isZombie stays null ("unknown"). The collateral ratio is left to the
 * caller, which has the price.
 */
export function formatLive(trove: Trove, state: LiveState): Loan {
	const indexed = indexedLoan(trove, COLLATERAL_SYMBOLS);
	const key = liveKey(indexed.collateralIndex, indexed.troveId);
	const read = state.reads[key];
	if (!read) return { ...indexed, figures: state.failed[key] ? 'failed' : 'indexed' };
	const { data } = read;

	return {
		...indexed,
		isZombie: read.zombie,
		status: read.closed ?? indexed.status,
		batchManager: read.batchManager,
		isInBatch: read.batchManager !== null,
		figures: state.failed[key] ? 'failed' : 'live',
		debt: data.entireDebt,
		deposit: data.entireColl,
		// For a batched trove the contract already reports the batch's rate
		// here, so this stays correct for delegated loans too.
		interestRate: data.annualInterestRate,
		interestRatePercent: (Number(data.annualInterestRate) / 1e18) * 100,
		// Drives the rate form's "free until" cooldown readout; the subgraph
		// has no equivalent field.
		lastInterestRateAdjTime: data.lastInterestRateAdjTime
	};
}

/**
 * The troves to read for a chain listing: the ones the scans found, plus
 * any added by hand that they didn't, and how many the scans missed beyond
 * those added by hand
 */
export function chainTargets(
	owned: OwnerTroves,
	manual: OwnerTrove[]
): { targets: { branchId: BranchId; troveId: string }[]; unlisted: number } {
	const foundKeys = new Set(owned.troves.map((t) => liveKey(t.branchId, troveIdHex(t.troveId))));
	const extra = manual.filter((t) => !foundKeys.has(liveKey(t.branchId, troveIdHex(t.troveId))));
	// The ones added by hand are among the troves the scans missed
	let unlisted = 0;
	for (const [branchId, missing] of Object.entries(owned.missingByBranch)) {
		const added = extra.filter((t) => t.branchId === Number(branchId)).length;
		unlisted += Math.max(0, missing - added);
	}
	const targets = [...owned.troves, ...extra].map((t) => ({
		branchId: t.branchId,
		troveId: troveIdHex(t.troveId)
	}));
	return { targets, unlisted };
}

/**
 * A trove found on the chain, in the subgraph's shape, with the figures of
 * its first live read standing in for the indexed ones
 */
export function chainTrove(read: LiveRead, borrower: string): Trove {
	const rate = read.data.annualInterestRate.toString();
	return {
		id: read.key,
		troveId: read.troveId,
		borrower,
		status: 'active',
		collateral: { id: String(read.branchId), collIndex: read.branchId },
		deposit: read.data.entireColl.toString(),
		debt: read.data.entireDebt.toString(),
		stake: '0',
		interestRate: read.batchManager ? '0' : rate,
		interestBatch: read.batchManager
			? {
					id: `${read.branchId}:${read.batchManager}`,
					batchManager: read.batchManager,
					debt: '0',
					coll: '0',
					annualInterestRate: rate,
					annualManagementFee: '0'
				}
			: null,
		createdAt: '0',
		updatedAt: '0',
		closedAt: null,
		// Only the subgraph knows how a trove was opened; whether it can be
		// levered is read from its receiver either way
		mightBeLeveraged: false
	};
}

/** A chain listing's rows, one per trove read; a trove that couldn't be read is a failure */
export function chainRows(
	results: PromiseSettledResult<LiveRead>[],
	borrower: string
): { rows: Trove[]; failures: number } {
	const rows: Trove[] = [];
	let failures = 0;
	for (const result of results) {
		if (result.status === 'fulfilled') rows.push(chainTrove(result.value, borrower.toLowerCase()));
		else failures++;
	}
	return { rows, failures };
}

function readRedemptions(trove: Trove): Loan['redemptions'] {
	if (trove.status !== 'redeemed' || !trove.redemptionCount || !trove.lastUserActionAt) {
		return null;
	}
	return {
		count: trove.redemptionCount,
		since: new Date(Number(trove.lastUserActionAt) * 1000),
		debt: BigInt(trove.redeemedDebt ?? 0),
		coll: BigInt(trove.redeemedColl ?? 0)
	};
}

/**
 * A subgraph trove as a loan whose figures are the subgraph's (`figures:
 * 'indexed'`), and whatever only the chain knows unknown
 */
export function indexedLoan(trove: Trove, collateralSymbols: string[]): Loan {
	const collIndex = troveBranch(trove);

	// A batched trove's rate is the batch's, and the subgraph deliberately
	// zeroes Trove.interestRate once it joins one (TroveManager.mapping.ts:
	// `trove.interestRate = BigInt.zero()` on BatchedTroveUpdated) because the
	// rate is tracked at batch level. Reading the trove field alone reports
	// every delegated loan at 0%, which also feeds redemption risk and the
	// rate comparisons — not just the displayed number.
	const interestRate = trove.interestBatch
		? BigInt(trove.interestBatch.annualInterestRate)
		: BigInt(trove.interestRate);

	return {
		id: trove.id,
		troveId: trove.troveId,
		collateralIndex: collIndex,
		collateralSymbol: collateralSymbols[collIndex] || 'UNKNOWN',
		status: trove.status,
		deposit: BigInt(trove.deposit),
		debt: BigInt(trove.debt),
		interestRate,
		interestRatePercent: (Number(interestRate) / 1e18) * 100,
		isInBatch: trove.interestBatch !== null,
		batchManager: trove.interestBatch?.batchManager || null,
		createdAt: new Date(Number(trove.createdAt) * 1000),
		updatedAt: new Date(Number(trove.updatedAt) * 1000),
		mightBeLeveraged: trove.mightBeLeveraged,
		// Only the chain knows; the subgraph has no zombie state at all
		isZombie: null,
		// Not indexed by the subgraph either — filled from getLatestTroveData
		lastInterestRateAdjTime: null,
		figures: 'indexed',
		redemptions: readRedemptions(trove)
	};
}
