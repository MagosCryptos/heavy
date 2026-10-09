// Redemption utilities
// Fetch real redemption rates from CollateralRegistry

import { readContract, simulateContract } from '@wagmi/core';
import { zeroAddress } from 'viem';
import { wagmiConfig, getProtocolContract } from '#lib/web3/index.js';

/**
 * Default max iterations per collateral branch for redemptions.
 * Matches the reference frontend (REDEMPTION_MAX_ITERATIONS_PER_COLL).
 */
export const REDEMPTION_MAX_ITERATIONS_PER_COLL = 25;

/**
 * Accepted slippage on the redemption fee and received collateral:
 * 0.1%, 18 decimals. Matches the reference frontend.
 */
export const REDEMPTION_SLIPPAGE_TOLERANCE = 10n ** 15n;

/**
 * Shortfall below which a simulation's truncatedBold is treated as equal to
 * the requested amount: truncateRedemption's proportional split rounds down,
 * so it routinely returns a few wei less than the input even when no
 * iteration cap was hit. 100 wei, matches the reference frontend
 * (TRUNCATED_THRESHOLD).
 */
export const REDEMPTION_TRUNCATION_DUST = 100n;

/**
 * The BOLD amount a redemption must be capped at, or null if no capping
 * applies. On-chain the fee rate is computed from the ATTEMPTED amount, so
 * submitting more than the iteration limit can redeem either overpays the
 * fee on everything redeemed or reverts on the max-fee check — requests must
 * be capped at the simulated truncatedBold.
 */
export function getTruncatedAmount(requested: bigint, truncatedBold: bigint): bigint | null {
	return requested - truncatedBold > REDEMPTION_TRUNCATION_DUST ? truncatedBold : null;
}

export interface RedemptionSimulation {
	// BOLD that can actually be redeemed with the given iteration limit
	truncatedBold: bigint;
	// Redemption rate that would apply (18 decimals)
	feePct: bigint;
	// Collateral received per branch, indexed by branch id (18 decimals)
	collRedeemed: bigint[];
}

/**
 * Simulate a redemption via RedemptionHelper.truncateRedemption.
 * The function mutates state, so it must run as an eth_call simulation;
 * the zero address lets it run without a connected wallet.
 */
export async function simulateRedemption(
	boldAmount: bigint,
	maxIterationsPerCollateral: number
): Promise<RedemptionSimulation> {
	const redemptionHelper = getProtocolContract('RedemptionHelper');

	const { result } = await simulateContract(wagmiConfig, {
		...redemptionHelper,
		functionName: 'truncateRedemption',
		args: [boldAmount, BigInt(maxIterationsPerCollateral)],
		account: zeroAddress
	});

	const [truncatedBold, feePct, redeemed] = result as unknown as [
		bigint,
		bigint,
		Array<{ bold: bigint; coll: bigint }>
	];

	return {
		truncatedBold,
		feePct,
		collRedeemed: redeemed.map(({ coll }) => coll)
	};
}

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
