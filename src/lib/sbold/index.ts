// SBOLD vault utilities
// External vault managed by K3 Capital for yield-bearing BOLD deposits

import type { Address } from '#lib/types/index.js';
import { SBoldAbi } from '#lib/abi/index.js';
import { SBOLD_ADDRESS, isSboldEnabled, BRANCHES } from '#lib/web3/env.js';
import { wagmiConfig } from '#lib/web3/index.js';
import { readContract } from '@wagmi/core';

// Re-export config functions
export { isSboldEnabled, isYboldEnabled, SBOLD_ADDRESS, YBOLD_URL } from '#lib/web3/env.js';

// Fee threshold - if fee is below this % of deposit, consider it negligible
export const NEGLIGIBLE_FEE_THRESHOLD = 0.0001; // 0.01%

/**
 * SBOLD position data
 */
export interface SboldPosition {
	owner: Address;
	sboldBalance: bigint; // sBOLD share balance
	boldValue: bigint; // Underlying BOLD value (maxWithdraw)
}

/**
 * SBOLD deposit preview
 */
export interface SboldDepositPreview {
	boldAmount: bigint; // Input BOLD amount
	sboldAmount: bigint; // Shares to receive
	feeAmount: bigint; // Entry fee
	isFeeNegligible: boolean;
}

/**
 * SBOLD redeem preview
 */
export interface SboldRedeemPreview {
	sboldAmount: bigint; // Input sBOLD shares
	boldAmount: bigint; // BOLD to receive
}

/**
 * SBOLD pool statistics
 */
export interface SboldStats {
	totalSupply: bigint; // Total sBOLD shares
	totalBold: bigint; // Total BOLD in vault
	sboldRate: number; // Exchange rate (totalBold / totalSupply)
	weights: { branchId: number; weight: number }[]; // Weight per stability pool
}

/**
 * Get the SBOLD contract config
 */
export function getSboldContract() {
	if (!isSboldEnabled() || !SBOLD_ADDRESS) {
		throw new Error('SBOLD is not enabled');
	}
	return {
		address: SBOLD_ADDRESS,
		abi: SBoldAbi
	} as const;
}

/**
 * Fetch user's SBOLD position
 */
export async function getSboldPosition(account: Address): Promise<SboldPosition | null> {
	if (!isSboldEnabled() || !SBOLD_ADDRESS) {
		return null;
	}

	const contract = getSboldContract();

	try {
		const [sboldBalance, boldValue] = await Promise.all([
			readContract(wagmiConfig, {
				...contract,
				functionName: 'balanceOf',
				args: [account]
			}),
			readContract(wagmiConfig, {
				...contract,
				functionName: 'maxWithdraw',
				args: [account]
			})
		]);

		return {
			owner: account,
			sboldBalance,
			boldValue
		};
	} catch (error) {
		console.error('Failed to fetch SBOLD position:', error);
		return null;
	}
}

/**
 * Preview BOLD deposit to get sBOLD shares
 */
export async function previewSboldDeposit(boldAmount: bigint): Promise<SboldDepositPreview | null> {
	if (!isSboldEnabled() || !SBOLD_ADDRESS || boldAmount === 0n) {
		return null;
	}

	const contract = getSboldContract();

	try {
		// Get shares from deposit
		const sboldAmount = await readContract(wagmiConfig, {
			...contract,
			functionName: 'previewDeposit',
			args: [boldAmount]
		});

		// Calculate the BOLD value of those shares to find the fee
		const boldMinusFee = await readContract(wagmiConfig, {
			...contract,
			functionName: 'convertToAssets',
			args: [sboldAmount]
		});

		const feeAmount = boldAmount - boldMinusFee;
		const isFeeNegligible =
			boldAmount > 0n
				? Number(feeAmount) / Number(boldAmount) < NEGLIGIBLE_FEE_THRESHOLD
				: true;

		return {
			boldAmount,
			sboldAmount,
			feeAmount,
			isFeeNegligible
		};
	} catch (error) {
		console.error('Failed to preview SBOLD deposit:', error);
		return null;
	}
}

/**
 * Preview sBOLD redemption to get BOLD
 */
export async function previewSboldRedeem(sboldAmount: bigint): Promise<SboldRedeemPreview | null> {
	if (!isSboldEnabled() || !SBOLD_ADDRESS || sboldAmount === 0n) {
		return null;
	}

	const contract = getSboldContract();

	try {
		const boldAmount = await readContract(wagmiConfig, {
			...contract,
			functionName: 'previewRedeem',
			args: [sboldAmount]
		});

		return {
			sboldAmount,
			boldAmount
		};
	} catch (error) {
		console.error('Failed to preview SBOLD redeem:', error);
		return null;
	}
}

/**
 * Get SBOLD pool statistics
 */
export async function getSboldStats(): Promise<SboldStats | null> {
	if (!isSboldEnabled() || !SBOLD_ADDRESS) {
		return null;
	}

	const contract = getSboldContract();

	try {
		// Fetch total supply and fragments
		const [totalSupply, fragments] = await Promise.all([
			readContract(wagmiConfig, {
				...contract,
				functionName: 'totalSupply'
			}),
			readContract(wagmiConfig, {
				...contract,
				functionName: 'calcFragments'
			})
		]);

		const totalBold = fragments[0]; // First element is totalBold

		// Fetch weights for each branch
		const branchCount = BRANCHES.length;
		const weightPromises = Array.from({ length: branchCount }, (_, i) =>
			readContract(wagmiConfig, {
				...contract,
				functionName: 'sps',
				args: [BigInt(i)]
			})
		);

		const spsResults = await Promise.all(weightPromises);

		const weights = spsResults.map(([_, weight], index) => ({
			branchId: index,
			// Weight is in basis points (100_00 = 100%)
			weight: Number(weight) / 100_00
		}));

		// Calculate exchange rate
		const sboldRate =
			totalSupply > 0n ? Number(totalBold) / Number(totalSupply) : 1;

		return {
			totalSupply,
			totalBold,
			sboldRate,
			weights
		};
	} catch (error) {
		console.error('Failed to fetch SBOLD stats:', error);
		return null;
	}
}

/**
 * Get current sBOLD exchange rate
 */
export async function getSboldRate(): Promise<number | null> {
	if (!isSboldEnabled() || !SBOLD_ADDRESS) {
		return null;
	}

	const contract = getSboldContract();

	try {
		const rate = await readContract(wagmiConfig, {
			...contract,
			functionName: 'getSBoldRate'
		});
		// Rate is in 18 decimals
		return Number(rate) / 1e18;
	} catch (error) {
		console.error('Failed to fetch SBOLD rate:', error);
		return null;
	}
}

/**
 * Calculate weighted APR for SBOLD based on stability pool APRs
 * @param poolAprs - APRs for each stability pool (0=ETH, 1=WSTETH, 2=RETH)
 * @param weights - Weight allocation for each pool (from getSboldStats)
 */
export function calculateSboldApr(
	poolAprs: (number | null)[],
	weights: { branchId: number; weight: number }[]
): number {
	let weightedSum = 0;
	let totalWeight = 0;

	for (const { branchId, weight } of weights) {
		const apr = poolAprs[branchId];
		if (apr !== null && weight > 0) {
			weightedSum += apr * weight;
			totalWeight += weight;
		}
	}

	return totalWeight > 0 ? weightedSum / totalWeight : 0;
}

/**
 * Format sBOLD amount for display (18 decimals)
 */
export function formatSbold(amount: bigint, decimals = 4): string {
	const value = Number(amount) / 1e18;
	return value.toLocaleString(undefined, {
		minimumFractionDigits: decimals,
		maximumFractionDigits: decimals
	});
}
