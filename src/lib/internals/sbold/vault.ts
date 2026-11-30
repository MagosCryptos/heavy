// SBOLD vault utilities
// External vault managed by K3 Capital for yield-bearing BOLD deposits
//
// A read returns null only when sBOLD is off (or, for a preview, for a zero
// amount). A failed read throws, so a caller can tell the vault being off
// from the RPC failing.

import type { Address } from '#lib/types/index.js';
import { SBoldAbi } from '#lib/internals/abi/index.js';
import { SBOLD_ADDRESS, isSboldEnabled, BRANCHES } from '#lib/internals/web3/env.js';
import { wagmiConfig } from '#lib/internals/web3/index.js';
import { readContract } from '#lib/query/index.js';
import type { KeyedRead } from '#lib/query/index.js';

// Re-export config functions
export { isSboldEnabled, isYboldEnabled, SBOLD_ADDRESS } from '#lib/internals/web3/env.js';

// Fee threshold - if fee is below this % of deposit, consider it negligible
const NEGLIGIBLE_FEE_THRESHOLD = 0.0001; // 0.01%

/**
 * SBOLD position data
 */
export interface SboldPosition {
	owner: Address;
	sboldBalance: bigint; // sBOLD share balance
	boldValue: bigint; // Underlying BOLD value (maxWithdraw)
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
/**
 * An account's sBOLD position as a value to hold: the key every holder of it
 * shares (the sBOLD store for the connected account, the account page for the
 * one it shows), and the read
 */
export function sboldPositionOf(account: Address): KeyedRead<SboldPosition | null> {
	return { key: ['sboldPosition', account.toLowerCase()], read: () => getSboldPosition(account) };
}

export async function getSboldPosition(account: Address): Promise<SboldPosition | null> {
	if (!isSboldEnabled() || !SBOLD_ADDRESS) {
		return null;
	}

	const contract = getSboldContract();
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
}

/**
 * Preview BOLD deposit to get sBOLD shares
 */
export async function previewSboldDeposit(boldAmount: bigint): Promise<{
	boldAmount: bigint; // Input BOLD amount
	sboldAmount: bigint; // Shares to receive
	feeAmount: bigint; // Entry fee
	isFeeNegligible: boolean;
} | null> {
	if (!isSboldEnabled() || !SBOLD_ADDRESS || boldAmount === 0n) {
		return null;
	}

	const contract = getSboldContract();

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
		boldAmount > 0n ? Number(feeAmount) / Number(boldAmount) < NEGLIGIBLE_FEE_THRESHOLD : true;

	return {
		boldAmount,
		sboldAmount,
		feeAmount,
		isFeeNegligible
	};
}

/**
 * Preview sBOLD redemption to get BOLD
 */
export async function previewSboldRedeem(sboldAmount: bigint): Promise<{
	sboldAmount: bigint; // Input sBOLD shares
	boldAmount: bigint; // BOLD to receive
} | null> {
	if (!isSboldEnabled() || !SBOLD_ADDRESS || sboldAmount === 0n) {
		return null;
	}

	const boldAmount = await readContract(wagmiConfig, {
		...getSboldContract(),
		functionName: 'previewRedeem',
		args: [sboldAmount]
	});

	return {
		sboldAmount,
		boldAmount
	};
}

/**
 * Get SBOLD pool statistics
 */
export async function getSboldStats(): Promise<SboldStats | null> {
	if (!isSboldEnabled() || !SBOLD_ADDRESS) {
		return null;
	}

	const contract = getSboldContract();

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
	const spsResults = await Promise.all(
		Array.from({ length: branchCount }, (_, i) =>
			readContract(wagmiConfig, {
				...contract,
				functionName: 'sps',
				args: [BigInt(i)]
			})
		)
	);

	// The vault lists its pools by its own index. The branch of each is the one
	// whose stability pool it is, not the one at the same index: the APR weights
	// the branches' pool APRs by this, so a pool in another slot, or one that
	// is not a pool of this deployment, must not pass for the branch at its index
	const weights = spsResults.map(([pool, weight]) => {
		const branch = BRANCHES.find(
			(candidate) => candidate.contracts.STABILITY_POOL.toLowerCase() === pool.toLowerCase()
		);
		if (!branch) {
			throw new Error(`sBOLD allocates to ${pool}, which is no stability pool of this deployment`);
		}
		return {
			branchId: branch.id,
			// Weight is in basis points (100_00 = 100%)
			weight: Number(weight) / 100_00
		};
	});

	// Calculate exchange rate
	const sboldRate = totalSupply > 0n ? Number(totalBold) / Number(totalSupply) : 1;

	return {
		totalSupply,
		totalBold,
		sboldRate,
		weights
	};
}

/**
 * Calculate weighted APR for SBOLD based on stability pool APRs
 * @param poolAprs - APRs for each stability pool (0=ETH, 1=WSTETH, 2=RETH)
 * @param weights - Weight allocation for each pool (from getSboldStats)
 * @returns null when no pool with weight has a figure: unknown, not 0%
 */
export function calculateSboldApr(
	poolAprs: (number | null)[],
	weights: { branchId: number; weight: number }[]
): number | null {
	let weightedSum = 0;
	let totalWeight = 0;

	for (const { branchId, weight } of weights) {
		const apr = poolAprs[branchId];
		if (typeof apr === 'number' && weight > 0) {
			weightedSum += apr * weight;
			totalWeight += weight;
		}
	}

	return totalWeight > 0 ? weightedSum / totalWeight : null;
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
