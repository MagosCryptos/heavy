// An account's stability-pool deposits, one per branch

import { BRANCHES } from '#lib/internals/web3/env.js';
import { readContracts } from '#lib/query/index.js';
import type { Address, EarnPosition } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract } from '#lib/internals/web3/index.js';
import { requireResults } from '#lib/internals/web3/results.js';
import type { KeyedRead } from '#lib/query/index.js';

/**
 * An account's deposits as a value to hold: the key every holder of them
 * shares (the positions store for the connected account, the account page for
 * the one it shows), and the read
 */
export function earnPositionsOf(account: Address): KeyedRead<EarnPosition[]> {
	return { key: ['earnPositions', account.toLowerCase()], read: () => readEarnPositions(account) };
}

/**
 * The account's deposit and gains in each branch's stability pool, zero
 * where it has none. A failed read throws, rather than showing a zero
 * deposit or gain.
 */
export async function readEarnPositions(account: Address): Promise<EarnPosition[]> {
	return Promise.all(
		BRANCHES.map(async (branch) => {
			const SP = getBranchContract(branch.id, 'StabilityPool');

			// A zero initialValue picked claimAllCollGains for a deposit that
			// still has one
			const [deposit, collGain, yieldGain, stashedColl, initialDeposit] = requireResults(
				await readContracts(wagmiConfig, {
					contracts: [
						{
							...SP,
							functionName: 'getCompoundedBoldDeposit',
							args: [account]
						},
						{
							...SP,
							functionName: 'getDepositorCollGain',
							args: [account]
						},
						{
							...SP,
							functionName: 'getDepositorYieldGainWithPending',
							args: [account]
						},
						{
							...SP,
							functionName: 'stashedColl',
							args: [account]
						},
						{
							...SP,
							functionName: 'deposits',
							args: [account]
						}
					],
					allowFailure: true
				}),
				`${branch.symbol} stability pool deposit`
			);

			return {
				branchId: branch.id,
				symbol: branch.symbol,
				deposit,
				// Recorded initialValue — see EarnPosition.initialDeposit
				initialDeposit,
				// Claimable collateral = pending gain + previously stashed.
				// Compounding (withdrawFromSP(0, false)) moves the pending gain
				// into stashedColl — without it, claimable would wrongly show 0
				// after a compound.
				collGain: collGain + stashedColl,
				yieldGain
			};
		})
	);
}
