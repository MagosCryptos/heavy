// Redemption utilities
// Fetch real redemption rates from CollateralRegistry

import { readContract } from '@wagmi/core';
import { wagmiConfig, getProtocolContract } from '$lib/web3';

/**
 * Get the current redemption rate with decay applied
 * The rate starts at baseRate and decays over time towards the minimum (0.5%)
 * @returns Rate as bigint (18 decimals, e.g., 0.005e18 = 0.5%)
 */
export async function getRedemptionRateWithDecay(): Promise<bigint> {
	const collateralRegistry = getProtocolContract('CollateralRegistry');

	return readContract(wagmiConfig, {
		...collateralRegistry,
		functionName: 'getRedemptionRateWithDecay'
	});
}

/**
 * Get the base redemption rate (before decay)
 * @returns Rate as bigint (18 decimals)
 */
export async function getBaseRedemptionRate(): Promise<bigint> {
	const collateralRegistry = getProtocolContract('CollateralRegistry');

	return readContract(wagmiConfig, {
		...collateralRegistry,
		functionName: 'baseRate'
	});
}

/**
 * Get the redemption rate that would apply for a specific redeem amount
 * Takes into account the increase in baseRate that would occur from this redemption
 * @param redeemAmount - Amount in BOLD to redeem (wei, 18 decimals)
 * @returns Rate as bigint (18 decimals)
 */
export async function getRedemptionRateForAmount(redeemAmount: bigint): Promise<bigint> {
	const collateralRegistry = getProtocolContract('CollateralRegistry');

	return readContract(wagmiConfig, {
		...collateralRegistry,
		functionName: 'getRedemptionRateForRedeemedAmount',
		args: [redeemAmount]
	});
}

/**
 * Get the effective redemption fee in BOLD for a given redeem amount
 * @param redeemAmount - Amount in BOLD to redeem (wei, 18 decimals)
 * @returns Fee in BOLD (wei, 18 decimals)
 */
export async function getRedemptionFeeInBold(redeemAmount: bigint): Promise<bigint> {
	const collateralRegistry = getProtocolContract('CollateralRegistry');

	return readContract(wagmiConfig, {
		...collateralRegistry,
		functionName: 'getEffectiveRedemptionFeeInBold',
		args: [redeemAmount]
	});
}

/**
 * Convert redemption rate to percentage
 * @param rate - Rate as bigint (18 decimals)
 * @returns Rate as percentage (e.g., 0.5 for 0.5%)
 */
export function redemptionRateToPercent(rate: bigint): number {
	return Number(rate) / 1e16; // Convert from 18 decimals to percentage
}

/**
 * Format redemption fee for display
 * @param fee - Fee in BOLD (wei, 18 decimals)
 * @returns Formatted string (e.g., "12.5 BOLD")
 */
export function formatRedemptionFee(fee: bigint): string {
	const amount = Number(fee) / 1e18;
	if (amount >= 1) {
		return `${amount.toFixed(2)} BOLD`;
	}
	return `${amount.toFixed(4)} BOLD`;
}

/**
 * Minimum redemption rate (0.5%)
 * The rate cannot go below this value
 */
export const MIN_REDEMPTION_RATE = BigInt(5e15); // 0.5% = 0.005 * 1e18

/**
 * Check if a redemption rate is at the minimum
 * @param rate - Rate as bigint (18 decimals)
 * @returns True if at minimum rate
 */
export function isMinimumRedemptionRate(rate: bigint): boolean {
	return rate <= MIN_REDEMPTION_RATE;
}
