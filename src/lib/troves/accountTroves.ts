// Any account's troves, for the account page, without the troves store: that
// store holds the connected account's, which the loan page acts on

import {
	graphQuery,
	isLiveTroveStatus,
	TROVES_BY_ACCOUNT,
	troveBranch,
	type TrovesByAccountResponse
} from '#lib/graphql/index.js';
import type { Address } from '#lib/types/index.js';
import { findOwnerTroves } from './chainIndex.js';
import {
	chainRows,
	chainTargets,
	formatLive,
	knownBranchTroves,
	liveState,
	readLive
} from './live.js';
import type { Loan } from './loan.js';
import { findUnindexed, type Unindexed } from './unindexed.js';

export interface AccountTroves {
	/** Live figures laid over the subgraph's */
	troves: Loan[];
	/** 'chain' when the subgraph failed and the chain listed them */
	source: 'subgraph' | 'chain';
	/** How many neither the subgraph nor the chain scans listed */
	unlistedCount: number;
	/** How many the subgraph hadn't indexed, which the chain supplied (in `troves`) */
	unindexedCount: number;
}

/**
 * An account's troves: the ones it holds, and the liquidated ones it held
 * (the subgraph's previousOwner). When the subgraph fails they are listed
 * from the chain, as the troves store does, which leaves out liquidated
 * ones and can miss some. Throws the subgraph's error when the chain can't
 * list them either.
 */
export async function readAccountTroves(account: Address): Promise<AccountTroves> {
	let indexed: TrovesByAccountResponse['troves'];
	try {
		indexed = knownBranchTroves(
			(
				await graphQuery<TrovesByAccountResponse>(TROVES_BY_ACCOUNT, {
					borrower: account.toLowerCase()
				})
			).troves
		);
	} catch (subgraphError) {
		console.error('Failed to fetch troves:', subgraphError);
		try {
			return await readFromChain(account);
		} catch (chainError) {
			console.error('Failed to list troves from the chain:', chainError);
			throw subgraphError;
		}
	}

	// The subgraph runs behind the chain: complete a list that is short of
	// what the account holds
	let unindexed: Unindexed = { rows: [], reads: [], missing: 0 };
	try {
		unindexed = await findUnindexed(account, indexed);
	} catch (error) {
		console.error('Failed to check the chain for loans the subgraph lacks:', error);
	}

	const targets = indexed
		.filter((t) => isLiveTroveStatus(t.status))
		.map((t) => ({ branchId: troveBranch(t), troveId: t.troveId }));
	const results = await readLive(targets);
	const state = liveState(results, targets);
	// A trove that couldn't be read keeps its indexed figures
	if (state.failures > 0) console.error(`Failed to read ${state.failures} trove(s) live`);
	// The ones the chain supplied were just read: lay those reads over them too
	const supplied = liveState(
		unindexed.reads.map((value) => ({ status: 'fulfilled' as const, value })),
		unindexed.reads
	);
	const combined = {
		liveData: { ...state.liveData, ...supplied.liveData },
		zombieFlags: { ...state.zombieFlags, ...supplied.zombieFlags },
		closedOnChain: { ...state.closedOnChain, ...supplied.closedOnChain },
		batchManagers: { ...state.batchManagers, ...supplied.batchManagers },
		liveFailed: state.liveFailed
	};
	return {
		troves: [...indexed, ...unindexed.rows].map((t) => formatLive(t, combined)),
		source: 'subgraph',
		unlistedCount: unindexed.missing,
		unindexedCount: unindexed.rows.length
	};
}

async function readFromChain(account: Address): Promise<AccountTroves> {
	const { targets, unlisted } = chainTargets(await findOwnerTroves(account), []);
	const results = await readLive(targets);
	const { rows, failures } = chainRows(results, account);
	const state = liveState(results, targets);
	return {
		troves: rows.map((row) => formatLive(row, state)),
		source: 'chain',
		unlistedCount: unlisted + failures,
		unindexedCount: 0
	};
}
