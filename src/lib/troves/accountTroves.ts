// Any account's troves, for the account page, without the troves store: that
// store holds the connected account's, which the loan page acts on

import {
	graphQuery,
	isLiveTroveStatus,
	TROVES_BY_ACCOUNT,
	type FormattedTrove,
	type TrovesByAccountResponse
} from '#lib/graphql/index.js';
import type { Address, BranchId } from '#lib/types/index.js';
import { findOwnerTroves } from './chainIndex';
import { chainRows, chainTargets, formatLive, liveState, readLive } from './live';

export interface AccountTroves {
	/** Live figures laid over the subgraph's; collateralRatio is left null */
	troves: FormattedTrove[];
	/** 'chain' when the subgraph failed and the chain listed them */
	source: 'subgraph' | 'chain';
	/** How many a chain listing missed */
	unlistedCount: number;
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
		indexed = (
			await graphQuery<TrovesByAccountResponse>(TROVES_BY_ACCOUNT, {
				borrower: account.toLowerCase()
			})
		).troves;
	} catch (subgraphError) {
		console.error('Failed to fetch troves:', subgraphError);
		try {
			return await readFromChain(account);
		} catch (chainError) {
			console.error('Failed to list troves from the chain:', chainError);
			throw subgraphError;
		}
	}

	const targets = indexed
		.filter((t) => isLiveTroveStatus(t.status))
		.map((t) => ({ branchId: t.collateral.collIndex as BranchId, troveId: t.troveId }));
	const results = await readLive(targets);
	const state = liveState(results, targets);
	// A trove that couldn't be read keeps its indexed figures
	if (state.failures > 0) console.error(`Failed to read ${state.failures} trove(s) live`);
	return {
		troves: indexed.map((t) => formatLive(t, state)),
		source: 'subgraph',
		unlistedCount: 0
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
		unlistedCount: unlisted + failures
	};
}
