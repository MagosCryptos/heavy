// The most upfront fee a change of a loan's rate may be charged, which its
// transaction names and BorrowerOperations holds it to.

import { withFeeHeadroom } from '#lib/internals/protocol/rules.js';
import { Web3TermsMovedError } from '#lib/web3state/index.js';

/**
 * Just over the fee the form showed (`shownFee`), which the user agreed to:
 * maxUint256 would let any fee through. A change that would now be charged more
 * (`predictedFee`, taken as it is sent) is not sent: none is charged a fee the
 * form called free, as when the delegate has moved the batch's rate and the
 * loan would no longer leave at it. Where the form had no figure (null) its
 * review said a week's interest in words, and the fee predicted is capped.
 */
export function rateChangeFeeCap(predictedFee: bigint, shownFee: bigint | null): bigint {
	const cap = withFeeHeadroom(shownFee ?? predictedFee);
	if (predictedFee <= cap) return cap;
	throw new Web3TermsMovedError(
		shownFee === 0n
			? "This change was free when you started, and would now add an upfront fee of about a week's interest on your whole debt."
			: 'This change would now add an upfront fee over 10% higher than the one you were shown.'
	);
}
