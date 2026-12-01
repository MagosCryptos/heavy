// Wallet balance reads shared by the pages' Max buttons and balance checks.

import { getBalance, readContract, readContracts } from '#lib/web3state/index.js';
import type { Address, BranchId } from '#lib/types/index.js';
import { wagmiConfig } from './config.js';
import { getBranchContract, getProtocolContract } from './contracts.js';
import { isWethBranch } from './env.js';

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

/** An account's ETH */
export async function readEthBalance(account: Address): Promise<bigint> {
	return (await getBalance(wagmiConfig, { address: account })).value;
}

/**
 * An account's balance of a branch's collateral: native ETH on the ETH branch,
 * which is opened through the raw-ETH zapper, and the branch's CollToken on
 * the LST branches.
 */
export async function readCollateralBalance(branchId: BranchId, account: Address): Promise<bigint> {
	if (isWethBranch(branchId)) return readEthBalance(account);
	return readContract(wagmiConfig, {
		...getBranchContract(branchId, 'CollToken'),
		functionName: 'balanceOf',
		args: [account]
	});
}

/**
 * An account's ETH, wstETH, rETH, BOLD and LQTY, for the account page. The
 * tokens are read in one multicall, and one that fails is null; a failed
 * ETH read throws.
 */
export async function readTokenBalances(account: Address): Promise<
	{
		symbol: string;
		name: string;
		/** null when its read failed: it shows as "—", not 0 */
		balance: bigint | null;
	}[]
> {
	const [native, tokens] = await Promise.all([
		getBalance(wagmiConfig, { address: account }),
		readContracts(wagmiConfig, {
			allowFailure: true,
			contracts: [
				{ ...getBranchContract(1, 'CollToken'), functionName: 'balanceOf', args: [account] },
				{ ...getBranchContract(2, 'CollToken'), functionName: 'balanceOf', args: [account] },
				{ ...getProtocolContract('BoldToken'), functionName: 'balanceOf', args: [account] },
				{ ...getProtocolContract('LqtyToken'), functionName: 'balanceOf', args: [account] }
			]
		})
	]);
	const read = (result: (typeof tokens)[number]) =>
		result.status === 'success' ? result.result : null;
	return [
		{ symbol: 'ETH', name: 'Ethereum', balance: native.value },
		{ symbol: 'wstETH', name: 'Lido Staked ETH', balance: read(tokens[0]) },
		{ symbol: 'rETH', name: 'Rocket Pool ETH', balance: read(tokens[1]) },
		{ symbol: 'BOLD', name: 'BOLD Stablecoin', balance: read(tokens[2]) },
		{ symbol: 'LQTY', name: 'LQTY Token', balance: read(tokens[3]) }
	];
}
