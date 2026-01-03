// Transaction retry utilities
// Based on Liquity V2 error handling patterns

import { waitForTransactionReceipt } from '@wagmi/core';
import { wagmiConfig } from '$lib/web3';
import { verifyBlockNumberIndexation } from '$lib/graphql';
import { subgraphHealth } from '$lib/stores/subgraphHealth.svelte';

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
 * Check if an error is a gas estimation revert error
 */
export function isGasEstimationRevertError(error: unknown): boolean {
	const errorStr = String(error);
	return (
		errorStr.includes('EstimateGasExecutionError') ||
		(errorStr.includes('execution reverted') && errorStr.includes('Estimate Gas'))
	);
}

/**
 * Execute a function with owner index retry logic
 *
 * When opening a trove, we need a unique owner index. If the index is already taken,
 * we increment and retry. This handles race conditions when multiple troves are
 * being opened simultaneously.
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
			// Only retry on specific errors
			if (
				(isTroveExistsError(error) || isGasEstimationRevertError(error)) &&
				attempt < maxRetries - 1
			) {
				console.log(`Owner index ${ownerIndex} taken, retrying with ${ownerIndex + 1}...`);
				ownerIndex++;
				continue;
			}
			throw error;
		}
	}

	throw new Error('Failed to open trove after maximum retries');
}

/**
 * Verify a transaction and optionally wait for subgraph indexation
 *
 * @param hash - Transaction hash
 * @param waitForSubgraphIndexation - Whether to wait for subgraph to index the transaction
 * @returns Transaction receipt
 */
export async function verifyTransaction(
	hash: `0x${string}`,
	waitForSubgraphIndexationFlag = true
): Promise<{ blockNumber: bigint; status: 'success' | 'reverted' }> {
	// Wait for transaction confirmation
	const receipt = await waitForTransactionReceipt(wagmiConfig, { hash });

	// Skip subgraph wait if it's down or if explicitly disabled
	if (waitForSubgraphIndexationFlag && !subgraphHealth.hasError()) {
		try {
			await verifyBlockNumberIndexation(receipt.blockNumber);
		} catch (error) {
			console.warn('Failed to verify subgraph indexation:', error);
			// Don't fail the transaction for subgraph issues
		}
	}

	return {
		blockNumber: receipt.blockNumber,
		status: receipt.status
	};
}

/**
 * Execute a function with exponential backoff retry
 *
 * @param fn - Function to execute
 * @param options - Retry options
 * @returns Result of the function
 */
export async function withRetry<T>(
	fn: () => Promise<T>,
	options: {
		maxAttempts?: number;
		initialDelayMs?: number;
		maxDelayMs?: number;
		shouldRetry?: (error: unknown) => boolean;
	} = {}
): Promise<T> {
	const {
		maxAttempts = 3,
		initialDelayMs = 1000,
		maxDelayMs = 16000,
		shouldRetry = () => true
	} = options;

	let lastError: unknown;

	for (let attempt = 0; attempt < maxAttempts; attempt++) {
		try {
			return await fn();
		} catch (error) {
			lastError = error;

			if (!shouldRetry(error) || attempt === maxAttempts - 1) {
				throw error;
			}

			// Exponential backoff
			const delay = Math.min(initialDelayMs * 2 ** attempt, maxDelayMs);
			console.log(`Retry attempt ${attempt + 1}/${maxAttempts} after ${delay}ms...`);
			await new Promise((resolve) => setTimeout(resolve, delay));
		}
	}

	throw lastError;
}

/**
 * Helper to sleep for a specified duration
 */
export function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
