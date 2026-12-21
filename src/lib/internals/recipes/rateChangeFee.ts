// The most upfront fee a change of a loan's rate may be charged, which its
// transaction names and BorrowerOperations holds it to.

import { withFeeHeadroom } from '#lib/internals/protocol/rules.js';
import { Web3TermsMovedError } from '#lib/web3state/index.js';

/**
 * Just over the fee predicted as the change is sent, the figure the form
 * showed: maxUint256 would let any fee through. A change the form called free
 * (`noFee`) is not sent when the chain would charge for it by then, as when
 * the delegate has moved the batch's rate and the loan would no longer leave
 * at it: the user agreed to no fee.
 */
export function rateChangeFeeCap(predictedFee: bigint, { noFee }: { noFee: boolean }): bigint {
	if (noFee && predictedFee > 0n) {
		throw new Web3TermsMovedError(
			"This change was free when you started, and would now add an upfront fee of about a week's interest on your whole debt."
		);
	}
	return withFeeHeadroom(predictedFee);
}
