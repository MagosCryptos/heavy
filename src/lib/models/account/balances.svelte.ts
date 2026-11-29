// The balances the pages read: the connected wallet's (null with no wallet, and
// read again after a transaction that changes them) and, for the account page,
// any account's. Create during component initialisation.

import { wallet } from '#lib/stores/index.js';
import {
	readBoldBalance,
	readCollateralBalance,
	readLqtyBalance,
	readTokenBalances
} from '#lib/internals/web3/index.js';
import { DerivedResource } from '#lib/utils/reactive/derivedResource.svelte.js';
import type { DataTag } from '#lib/utils/reactive/invalidation.js';
import type { Address, BranchId } from '#lib/types/index.js';
import { walletResource } from './walletResource.svelte.js';

/**
 * A read made now, for a check as a transaction starts: the value held by
 * `walletBoldBalance` may be older.
 */
export { readBoldBalance };

/**
 * The wallet's BOLD balance. `when` limits the read to while it holds, and
 * `invalidatedBy` is what reads it again after a transaction (`null`: nothing).
 */
export function walletBoldBalance({
	when = () => true,
	invalidatedBy = 'balances'
}: { when?: () => boolean; invalidatedBy?: DataTag | null } = {}): DerivedResource<bigint> {
	return new DerivedResource<bigint>(
		() => {
			const account = wallet.address;
			return account && when()
				? { key: ['balance', 'BOLD', account], read: () => readBoldBalance(account) }
				: null;
		},
		{ label: 'fetch BOLD balance', invalidatedBy: invalidatedBy ?? undefined }
	);
}

/** The wallet's LQTY balance */
export function walletLqtyBalance(): DerivedResource<bigint> {
	return walletResource('lqtyBalance', 'fetch LQTY balance', readLqtyBalance, 'balances');
}

/**
 * The wallet's balance of a branch's collateral: native ETH on the ETH branch
 * (opened through the raw-ETH zapper), the branch's token otherwise. `when`
 * limits the read to while it holds.
 */
export function walletCollateralBalance(
	branchId: () => BranchId,
	when: () => boolean = () => true
): DerivedResource<bigint> {
	return new DerivedResource<bigint>(
		() => {
			const account = wallet.address;
			const branch = branchId();
			return account && when()
				? {
						key: ['balance', 'collateral', branch, account],
						read: () => readCollateralBalance(branch, account)
					}
				: null;
		},
		{ label: 'fetch collateral balance', invalidatedBy: 'balances' }
	);
}

/** An account's ETH, wstETH, rETH, BOLD and LQTY, for the account page; null while there is no account */
export function accountTokenBalances(
	account: () => Address | null
): DerivedResource<Awaited<ReturnType<typeof readTokenBalances>>> {
	return new DerivedResource(
		() => {
			const shown = account();
			return shown ? { key: ['tokenBalances', shown], read: () => readTokenBalances(shown) } : null;
		},
		{ label: 'load token balances', invalidatedBy: 'balances' }
	);
}
