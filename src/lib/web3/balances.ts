// Wallet balance reads shared by the pages' Max buttons and balance checks.

import { getBalance, readContract } from '@wagmi/core';
import type { Address, BranchId } from '#lib/types/index.js';
import { wagmiConfig } from './appkit';
import { getBranchContract, getProtocolContract } from './contracts';

/** An account's BOLD balance. */
export async function readBoldBalance(account: Address): Promise<bigint> {
	return readContract(wagmiConfig, {
		...getProtocolContract('BoldToken'),
		functionName: 'balanceOf',
		args: [account]
	});
}

/** An account's LQTY balance. */
export async function readLqtyBalance(account: Address): Promise<bigint> {
	return readContract(wagmiConfig, {
		...getProtocolContract('LqtyToken'),
		functionName: 'balanceOf',
		args: [account]
	});
}

/**
 * An account's balance of a branch's collateral: native ETH on the ETH branch,
 * which is opened through the raw-ETH zapper, and the branch's CollToken on
 * the LST branches.
 */
export async function readCollateralBalance(branchId: BranchId, account: Address): Promise<bigint> {
	if (branchId === 0) return (await getBalance(wagmiConfig, { address: account })).value;
	return readContract(wagmiConfig, {
		...getBranchContract(branchId, 'CollToken'),
		functionName: 'balanceOf',
		args: [account]
	});
}
