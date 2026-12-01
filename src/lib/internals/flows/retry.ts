// Transaction retry utilities
// Based on Liquity V2 error handling patterns

/**
 * Error codes that indicate a TroveExists conflict
 */
const TROVE_EXISTS_ERROR_CODE = '0xed58d81a';
const TROVE_EXISTS_MESSAGE = 'TroveExists';

/**
 * Check if an error is a TroveExists error
 * This happens when trying to open a trove with an owner index that's already in use
 */
export function isTroveExistsError(error: unknown): boolean {
	const errorStr = String(error);
	return errorStr.includes(TROVE_EXISTS_ERROR_CODE) || errorStr.includes(TROVE_EXISTS_MESSAGE);
}

/**
 * Execute a function with owner index retry logic
 *
 * When opening a trove, we need a unique owner index. If the index is already taken,
 * we increment and retry. This handles race conditions when multiple troves are
 * being opened simultaneously.
 *
 * Only a TroveExists failure is retried. Bumping the index on any revert —
 * which is what matching gas-estimation failures in general amounted to — makes
 * the wallet prompt again for something the index cannot fix: an ICR below MCR,
 * a debt under the floor, an insufficient balance or a leverage quote that has
 * moved all fail identically at every index, so the user would be asked to sign
 * the same doomed transaction up to maxRetries times.
 *
 * @param initialOwnerIndex - Starting owner index
 * @param fn - Function to execute that takes the owner index
 * @param maxRetries - Maximum number of retry attempts
 * @returns Result of the function
 */
export async function withOwnerIndexRetry<T>(
	initialOwnerIndex: number,
	fn: (ownerIndex: number) => Promise<T>,
	maxRetries = 20
): Promise<T> {
	let ownerIndex = initialOwnerIndex;

	for (let attempt = 0; attempt < maxRetries; attempt++) {
		try {
			return await fn(ownerIndex);
		} catch (error) {
			// Only an index collision is worth another attempt
			if (isTroveExistsError(error) && attempt < maxRetries - 1) {
				console.log(`Owner index ${ownerIndex} taken, retrying with ${ownerIndex + 1}...`);
				ownerIndex++;
				continue;
			}
			throw error;
		}
	}

	throw new Error('Failed to open trove after maximum retries');
}
