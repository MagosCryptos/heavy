import { describe, it, expect, vi } from 'vitest';
import { isTroveExistsError, withOwnerIndexRetry } from '#lib/internals/recipes/retry.js';

// The selector BorrowerOperations reverts with when an owner index is taken
const TROVE_EXISTS_SELECTOR = '0xed58d81a';

describe('isTroveExistsError', () => {
	it('matches the custom error selector a wallet surfaces raw', () => {
		expect(isTroveExistsError(new Error(`execution reverted: ${TROVE_EXISTS_SELECTOR}`))).toBe(
			true
		);
	});

	it('matches a decoded TroveExists name', () => {
		expect(isTroveExistsError(new Error('reverted with custom error TroveExists()'))).toBe(true);
	});

	it('does not match an unrelated revert', () => {
		expect(isTroveExistsError(new Error('ICR below MCR'))).toBe(false);
	});
});

describe('withOwnerIndexRetry', () => {
	it('returns the first result when the index is free', async () => {
		const fn = vi.fn().mockResolvedValue('hash');

		await expect(withOwnerIndexRetry(0, fn)).resolves.toBe('hash');
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn).toHaveBeenCalledWith(0);
	});

	it('increments the index past every collision', async () => {
		const fn = vi
			.fn()
			.mockRejectedValueOnce(new Error(TROVE_EXISTS_SELECTOR))
			.mockRejectedValueOnce(new Error(TROVE_EXISTS_SELECTOR))
			.mockResolvedValue('hash');

		await expect(withOwnerIndexRetry(3, fn)).resolves.toBe('hash');
		expect(fn.mock.calls.map(([index]) => index)).toEqual([3, 4, 5]);
	});

	it('gives up immediately on a revert the index cannot fix', async () => {
		// An ICR below MCR, a debt under the floor, an insufficient balance or a
		// stale leverage quote fail identically at every index. Retrying would
		// re-prompt the wallet for the same doomed transaction up to 20 times.
		const fn = vi.fn().mockRejectedValue(new Error('EstimateGasExecutionError: reverted'));

		await expect(withOwnerIndexRetry(0, fn)).rejects.toThrow('EstimateGasExecutionError');
		expect(fn).toHaveBeenCalledTimes(1);
	});

	it('does not retry a user rejection', async () => {
		const fn = vi.fn().mockRejectedValue(new Error('User rejected the request'));

		await expect(withOwnerIndexRetry(0, fn)).rejects.toThrow('User rejected');
		expect(fn).toHaveBeenCalledTimes(1);
	});

	it('stops after maxRetries of genuine collisions', async () => {
		const fn = vi.fn().mockRejectedValue(new Error(TROVE_EXISTS_SELECTOR));

		await expect(withOwnerIndexRetry(0, fn, 3)).rejects.toThrow(TROVE_EXISTS_SELECTOR);
		expect(fn).toHaveBeenCalledTimes(3);
	});
});
