import { describe, it, expect } from 'vitest';
import {
	ContractFunctionExecutionError,
	ContractFunctionRevertedError,
	encodeErrorResult,
	parseAbi
} from 'viem';
import { describeFlowStartError } from '#lib/internals/recipes/startError.js';
import {
	SAFE_CHECK_FAILED_MESSAGE,
	SAFE_SILENT_VERSION_MESSAGE,
	SAFE_UNSUPPORTED_MESSAGE
} from '#lib/internals/web3/wallet/safeMessages.js';

describe('describeFlowStartError', () => {
	it('surfaces the underlying message', () => {
		// startFlow rejects before the tx modal exists, so this string is the
		// only place a failed step build can be explained to the user.
		expect(describeFlowStartError(new Error('Your voting allocations could not be fetched.'))).toBe(
			'Could not prepare the transaction: Your voting allocations could not be fetched.'
		);
	});

	it('falls back for a non-Error rejection', () => {
		expect(describeFlowStartError('boom')).toBe(
			'Could not prepare the transaction. Check your connection and try again.'
		);
	});

	it('falls back for an Error with no message', () => {
		expect(describeFlowStartError(new Error(''))).toBe(
			'Could not prepare the transaction. Check your connection and try again.'
		);
	});

	it('falls back for undefined', () => {
		expect(describeFlowStartError(undefined)).toBe(
			'Could not prepare the transaction. Check your connection and try again.'
		);
	});

	// The owner check asks the loan's NFT, which burned with the loan. The page
	// said that "the transaction would fail", of a loan that was gone
	it('says that a loan closed or liquidated since the page read it is gone', () => {
		const abi = parseAbi(['function ownerOf(uint256) view returns (address)']);
		const reason = parseAbi(['error Error(string)']);
		const cause = new ContractFunctionRevertedError({
			abi,
			data: encodeErrorResult({ abi: reason, args: ['ERC721: invalid token ID'] }),
			functionName: 'ownerOf'
		});
		const error = new ContractFunctionExecutionError(cause, {
			abi,
			functionName: 'ownerOf',
			args: [42n]
		});

		expect(describeFlowStartError(error)).toBe(
			'Could not prepare the transaction: This loan no longer exists. It was closed or liquidated since the page read it.'
		);
	});

	// They say that nothing was sent and what to do, so no prefix
	it.each([SAFE_CHECK_FAILED_MESSAGE, SAFE_SILENT_VERSION_MESSAGE, SAFE_UNSUPPORTED_MESSAGE])(
		'shows a Safe check refusal as it is: %s',
		(message) => {
			expect(describeFlowStartError(new Error(message))).toBe(message);
		}
	);
});
