// The upfront fee a transaction would be charged, predicted for the page's
// inputs, to show. A rate change is held to what was shown
// (`internals/recipes/rateChangeFee.ts`); the forms that borrow send no limit
// (docs/decisions.md). Create during component initialisation.

import {
	predictAdjustInterestRateUpfrontFee,
	predictAdjustTroveUpfrontFee,
	predictJoinBatchUpfrontFee,
	predictOpenUpfrontFeeFor,
	predictRemoveFromBatchUpfrontFee
} from '#lib/internals/troves/fees.js';
import { Web3Value } from '#lib/web3state/index.js';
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
export function valueOfPredictedUpfrontFee(query: () => FeeQuery): Web3Value<bigint> {
	return new Web3Value({
		label: 'predict upfront fee',
		debounce: true,
		keepWhileLoading: true,
		forgetUnshown: true,
		read: predict,
		of: () => {
			const q = query();
			return q === null ? null : [q];
		}
	});
}

function predict(q: NonNullable<FeeQuery>): Promise<bigint> {
	switch (q.operation) {
		case 'open':
			return predictOpenUpfrontFeeFor(q.branchId, q.debt, q.rate, q.batchManager);
		case 'adjustDebt':
			return predictAdjustTroveUpfrontFee(q.branchId, BigInt(q.troveId), q.debt);
		case 'adjustRate':
			return predictAdjustInterestRateUpfrontFee(q.branchId, BigInt(q.troveId), q.rate);
		case 'joinBatch':
			return predictJoinBatchUpfrontFee(q.branchId, BigInt(q.troveId), q.batchManager);
		case 'removeFromBatch':
			return predictRemoveFromBatchUpfrontFee(q.branchId, BigInt(q.troveId), q.rate);
	}
}
