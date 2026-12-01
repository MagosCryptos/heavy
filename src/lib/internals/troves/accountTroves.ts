// Any account's troves, for the account page, without the troves state object: that
// state object holds the connected account's, which the loan page acts on

import {
	graphQuery,
	TROVES_BY_ACCOUNT,
	troveBranch,
	type Trove,
	type TrovesByAccountResponse
} from '#lib/internals/graphql/index.js';
import type { Address, BranchId, Loan } from '#lib/types/index.js';
import { findOwnerTroves } from './chainIndex.js';
import { isLiveTroveStatus } from '#lib/internals/protocol/rules.js';
import {
	chainRows,
	chainTargets,
	formatLive,
	knownBranchTroves,
	liveKey,
	liveState,
	readLive,
	type LiveRead
} from './live.js';
import { findUnindexed, type Unindexed } from './unindexed.js';

/** A trove whose figures are read from the chain */
interface Target {
	branchId: BranchId;
	troveId: string;
}

/**
 * Which troves an account was found to hold, and where they were listed:
 * given back to readAccountTroves, their figures are read again from the
 * chain without listing them again
 */
type Listing = {
	account: string;
	/**
	 * What the chain said of each listed trove at its last read that landed,
	 * by liveKey: a trove whose next read fails keeps it
	 */
	lastReads?: Record<string, LiveRead>;
} & (
	| {
			source: 'subgraph';
			/** The subgraph's rows, then the chain's for the ones it lacked */
			rows: Trove[];
			/** The rows still open, whose figures the chain holds */
			targets: Target[];
			unlistedCount: number;
			unindexedCount: number;
	  }
	| { source: 'chain'; targets: Target[]; unlistedCount: number }
);

export interface AccountTroves {
	/** Live figures laid over the subgraph's */
	troves: Loan[];
	/** 'chain' when the subgraph failed and the chain listed them */
	source: 'subgraph' | 'chain';
	/** How many neither the subgraph nor the chain scans listed */
	unlistedCount: number;
	/** How many the subgraph hadn't indexed, which the chain supplied (in `troves`) */
	unindexedCount: number;
	/** What was listed, to read the figures again from (`listing` of readAccountTroves) */
	listing: Listing;
}

/**
 * An account's troves: the ones it holds, and the liquidated ones it held
 * (the subgraph's previousOwner). When the subgraph fails they are listed
 * from the chain, as the troves state object does, which leaves out liquidated
 * ones and can miss some. Throws the subgraph's error when the chain can't
 * list them either. Given the `listing` of an earlier read for the same
 * account, only the figures are read again, from the chain: a page that
 * keeps them current doesn't ask the subgraph every block.
 */
export async function readAccountTroves(
	account: Address,
	listing?: Listing
): Promise<AccountTroves> {
	const owner = account.toLowerCase();
	if (listing?.account === owner) return readListed(account, listing);

	let indexed: TrovesByAccountResponse['troves'];
	try {
		indexed = knownBranchTroves(
			(await graphQuery<TrovesByAccountResponse>(TROVES_BY_ACCOUNT, { borrower: owner })).troves
		);
	} catch (subgraphError) {
		console.error('Failed to fetch troves:', subgraphError);
		try {
			const { targets, unlisted } = chainTargets(await findOwnerTroves(account), []);
			return await readListed(account, {
				account: owner,
				source: 'chain',
				targets,
				unlistedCount: unlisted
			});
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

	const targets = [
		...indexed
			.filter((t) => isLiveTroveStatus(t.status))
			.map((t) => ({ branchId: troveBranch(t), troveId: t.troveId })),
		...unindexed.reads.map(({ branchId, troveId }) => ({ branchId, troveId }))
	];
	// The ones the chain supplied were just read: those reads stand
	return readListed(
		account,
		{
			account: owner,
			source: 'subgraph',
			rows: [...indexed, ...unindexed.rows],
			targets,
			unlistedCount: unindexed.missing,
			unindexedCount: unindexed.rows.length
		},
		unindexed.reads
	);
}

/** The listed troves with what the chain holds of them now; `fresh` were read already */
async function readListed(
	account: Address,
	listing: Listing,
	fresh: LiveRead[] = []
): Promise<AccountTroves> {
	const read = new Set(fresh.map((r) => r.key));
	const targets = listing.targets.filter((t) => !read.has(liveKey(t.branchId, t.troveId)));
	const results = await readLive(targets);
	const { failed, failures } = liveState(results, targets);
	if (failures > 0) console.error(`Failed to read ${failures} trove(s) live`);

	// A trove whose read failed keeps the read before it, marked failed, as the
	// troves state object keeps it. The page reads them again once a block, and one
	// dropped would show the subgraph's figures, which can be a liquidation
	// behind, or, listed from the chain, no loan at all.
	const earlier = listing.lastReads ?? {};
	const kept = results.map((result, i): PromiseSettledResult<LiveRead> => {
		const target = targets[i];
		const before = target ? earlier[liveKey(target.branchId, target.troveId)] : undefined;
		return result.status === 'rejected' && before ? { status: 'fulfilled', value: before } : result;
	});
	const landed = [
		...fresh,
		...kept.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
	];
	const state = { reads: liveState(kept, targets).reads, failed };
	const next = { ...listing, lastReads: Object.fromEntries(landed.map((r) => [r.key, r])) };

	if (listing.source === 'chain') {
		// A chain listing's rows are its reads: one that failed with none before
		// it is a trove it can't show
		const { rows, failures: unread } = chainRows(kept, account);
		return {
			troves: rows.map((row) => formatLive(row, state)),
			source: 'chain',
			unlistedCount: listing.unlistedCount + unread,
			unindexedCount: 0,
			listing: next
		};
	}

	// A trove never read keeps its indexed figures
	const supplied = liveState(
		fresh.map((value) => ({ status: 'fulfilled' as const, value })),
		fresh
	);
	return {
		troves: listing.rows.map((t) =>
			formatLive(t, { ...state, reads: { ...state.reads, ...supplied.reads } })
		),
		source: 'subgraph',
		unlistedCount: listing.unlistedCount,
		unindexedCount: listing.unindexedCount,
		listing: next
	};
}
