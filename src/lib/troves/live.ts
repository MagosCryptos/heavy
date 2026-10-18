// A trove's live state, read from the chain, laid over the subgraph's record
// of it. Shared by the troves store (the connected account) and
// readAccountTroves (any account).

import {
	formatTrove,
	type FormattedTrove,
	type Trove,
	type TroveStatus
} from '#lib/graphql/index.js';
// By module path, not the $lib/transactions barrel: that barrel pulls in the
// transaction context, which imports the troves store.
import {
	getLatestTroveData,
	getTroveBatchManager,
	getTroveStatus,
	TROVE_STATUS_CLOSED_BY_OWNER,
	TROVE_STATUS_CLOSED_BY_LIQUIDATION,
	TROVE_STATUS_ZOMBIE,
	type LatestTroveData
} from '#lib/troves/troveData.js';
import { BRANCHES, toBranchId } from '#lib/web3/env.js';
import type { BranchId } from '#lib/types/index.js';
import type { OwnerTrove, OwnerTroves } from './chainIndex.js';

// Collateral symbols by branch, for formatting
export const COLLATERAL_SYMBOLS = BRANCHES.map((branch) => branch.symbol);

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

/** What the chain says about each trove read, keyed by liveKey */
export interface LiveState {
	liveData: Record<string, LatestTroveData>;
	zombieFlags: Record<string, boolean>;
	closedOnChain: Record<string, TroveStatus>;
	batchManagers: Record<string, string | null>;
	/** Troves whose latest read failed */
	liveFailed: Record<string, boolean>;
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
	const state: LiveState = {
		liveData: {},
		zombieFlags: {},
		closedOnChain: {},
		batchManagers: {},
		liveFailed: {}
	};
	let failures = 0;
	for (const [i, result] of results.entries()) {
		if (result.status === 'fulfilled') {
			const { key, status } = result.value;
			state.liveData[key] = result.value.data;
			state.zombieFlags[key] = status === TROVE_STATUS_ZOMBIE;
			if (status === TROVE_STATUS_CLOSED_BY_OWNER) state.closedOnChain[key] = 'closed';
			if (status === TROVE_STATUS_CLOSED_BY_LIQUIDATION) state.closedOnChain[key] = 'liquidated';
			state.batchManagers[key] = result.value.batchManager;
		} else {
			failures++;
			const target = targets[i];
			if (target) state.liveFailed[liveKey(target.branchId, target.troveId)] = true;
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
export function formatLive(trove: Trove, state: LiveState): FormattedTrove {
	const indexed = formatTrove(trove, COLLATERAL_SYMBOLS);
	const key = liveKey(indexed.collateralIndex, indexed.troveId);
	const live = state.liveData[key];
	const liveManager = state.batchManagers[key];

	return {
		...indexed,
		isZombie: state.zombieFlags[key] ?? null,
		status: state.closedOnChain[key] ?? indexed.status,
		...(key in state.batchManagers && {
			batchManager: liveManager,
			isInBatch: liveManager !== null
		}),
		figures: state.liveFailed[key] ? 'failed' : live ? 'live' : 'indexed',
		...(live && {
			debt: live.entireDebt,
			deposit: live.entireColl,
			// For a batched trove the contract already reports the batch's rate
			// here, so this stays correct for delegated loans too.
			interestRate: live.annualInterestRate,
			interestRatePercent: (Number(live.annualInterestRate) / 1e18) * 100,
			// Drives the rate form's "free until" cooldown readout; the subgraph
			// has no equivalent field.
			lastInterestRateAdjTime: live.lastInterestRateAdjTime
		})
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
