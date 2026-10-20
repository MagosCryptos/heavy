// Redemption utilities: the RedemptionHelper simulation and its limits

import { simulateContract } from '@wagmi/core';
import { zeroAddress } from 'viem';
import { wagmiConfig, getProtocolContract } from '#lib/internals/web3/index.js';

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
 * Convert redemption rate to percentage
 * @param rate - Rate as bigint (18 decimals)
 * @returns Rate as percentage (e.g., 0.5 for 0.5%)
 */
export function redemptionRateToPercent(rate: bigint): number {
	return Number(rate) / 1e16; // Convert from 18 decimals to percentage
}
