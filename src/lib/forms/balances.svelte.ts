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
import { AsyncValue } from '#lib/utils/reactive/asyncValue.svelte.js';
import type { DataTag } from '#lib/utils/reactive/invalidation.js';
import type { Address, BranchId } from '#lib/types/index.js';
import { walletValue } from './walletValue.svelte.js';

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
}: { when?: () => boolean; invalidatedBy?: DataTag | null } = {}): AsyncValue<bigint> {
	return new AsyncValue<bigint>(
		() => {
			const account = wallet.address;
			return account && when() ? () => readBoldBalance(account) : null;
		},
		{ label: 'fetch BOLD balance', invalidatedBy: invalidatedBy ?? undefined }
	);
}

/** The wallet's LQTY balance */
export function walletLqtyBalance(): AsyncValue<bigint> {
	return walletValue('fetch LQTY balance', readLqtyBalance, 'balances');
}

/**
 * The wallet's balance of a branch's collateral: native ETH on the ETH branch
 * (opened through the raw-ETH zapper), the branch's token otherwise. `when`
 * limits the read to while it holds.
 */
export function walletCollateralBalance(
	branchId: () => BranchId,
	when: () => boolean = () => true
): AsyncValue<bigint> {
	return new AsyncValue<bigint>(
		() => {
			const account = wallet.address;
			const branch = branchId();
			return account && when() ? () => readCollateralBalance(branch, account) : null;
		},
		{ label: 'fetch collateral balance', invalidatedBy: 'balances' }
	);
}

/** An account's ETH, wstETH, rETH, BOLD and LQTY, for the account page; null while there is no account */
export function accountTokenBalances(
	account: () => Address | null
): AsyncValue<Awaited<ReturnType<typeof readTokenBalances>>> {
	return new AsyncValue(
		() => {
			const shown = account();
			return shown ? () => readTokenBalances(shown) : null;
		},
		{ label: 'load token balances', invalidatedBy: 'balances' }
	);
}
