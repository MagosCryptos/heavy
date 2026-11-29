// The upfront fee a transaction would be charged, predicted for the page's
// inputs. Display-only: the on-chain cap is set by the flow. Create during
// component initialisation.

import {
	predictAdjustInterestRateUpfrontFee,
	predictAdjustTroveUpfrontFee,
	predictJoinBatchUpfrontFee,
	predictOpenUpfrontFeeFor,
	predictRemoveFromBatchUpfrontFee
} from '#lib/internals/troves/fees.js';
import { derivedQuery, type Web3Query } from '#lib/utils/reactive/web3Query.svelte.js';
import type { Address, BranchId } from '#lib/types/index.js';

type FeeQuery =
	| {
			/** Opening a trove: the batch manager if it joins one, else the rate it opens at */
			operation: 'open';
			branchId: BranchId;
			debt: bigint;
			rate: bigint;
			batchManager: Address | null;
	  }
	/** Raising a trove's debt by `debt` */
	| { operation: 'adjustDebt'; branchId: BranchId; troveId: string; debt: bigint }
	| { operation: 'adjustRate'; branchId: BranchId; troveId: string; rate: bigint }
	| { operation: 'joinBatch'; branchId: BranchId; troveId: string; batchManager: Address }
	/** Leaving a batch, at `rate` */
	| { operation: 'removeFromBatch'; branchId: BranchId; troveId: string; rate: bigint }
	| null;

/**
 * The fee for what `query` describes, or null while the page has nothing worth
 * quoting. Read debounced, and the last fee stays while the next is read. The
 * trove id is converted inside the read, where a bad one counts as a failed
 * prediction and not a broken effect.
 */
export function predictedUpfrontFee(query: () => FeeQuery): Web3Query<bigint> {
	return derivedQuery<bigint>(
		() => {
			const q = query();
			if (q === null) return null;
			return { key: ['upfrontFee', q], read: predict(q) };
		},
		{ label: 'predict upfront fee', debounce: true, keepWhileLoading: true, forgetUnshown: true }
	);
}

function predict(q: NonNullable<FeeQuery>): () => Promise<bigint> {
	switch (q.operation) {
		case 'open':
			return () => predictOpenUpfrontFeeFor(q.branchId, q.debt, q.rate, q.batchManager);
		case 'adjustDebt':
			return () => predictAdjustTroveUpfrontFee(q.branchId, BigInt(q.troveId), q.debt);
		case 'adjustRate':
			return () => predictAdjustInterestRateUpfrontFee(q.branchId, BigInt(q.troveId), q.rate);
		case 'joinBatch':
			return () => predictJoinBatchUpfrontFee(q.branchId, BigInt(q.troveId), q.batchManager);
		case 'removeFromBatch':
			return () => predictRemoveFromBatchUpfrontFee(q.branchId, BigInt(q.troveId), q.rate);
	}
}
