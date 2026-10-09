import { describe, it, expect } from 'vitest';
import { describeFlowStartError } from '#lib/transactions/startError.js';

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
});
