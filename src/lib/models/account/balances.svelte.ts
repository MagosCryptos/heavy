// The balances the pages read: the connected wallet's (null with no wallet,
// read once a block while a page shows them, since a transfer from elsewhere
// changes them, and after a transaction that does) and, for the account page,
// any account's. Create during component initialisation.

import { wallet } from '#lib/stores/index.js';
import {
	readBoldBalance,
	readCollateralBalance,
	readLqtyBalance,
	readTokenBalances
} from '#lib/internals/web3/index.js';
import { Web3Value } from '#lib/query/index.js';
import type { Address, BranchId } from '#lib/types/index.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

/**
 * A read made now, for a check as a transaction starts: the value held by
 * `walletBoldBalance` may be older.
 */
export { readBoldBalance };

/** The wallet's BOLD balance */
export function walletBoldBalance(): Web3Value<bigint> {
	return new Web3Value<bigint>({
		label: 'fetch BOLD balance',
		every: BLOCK_TIME_MS,
		invalidatedBy: 'balances',
		source: () => {
			const account = wallet.address;
			return account
				? { key: ['balance', 'BOLD', account], read: () => readBoldBalance(account) }
				: null;
		}
	});
}

/** The wallet's LQTY balance */
export function walletLqtyBalance(): Web3Value<bigint> {
	return new Web3Value<bigint>({
		label: 'fetch LQTY balance',
		every: BLOCK_TIME_MS,
		invalidatedBy: 'balances',
		source: () => {
			const account = wallet.address;
			return account
				? { key: ['balance', 'LQTY', account], read: () => readLqtyBalance(account) }
				: null;
		}
	});
}

/**
 * The wallet's balance of a branch's collateral: native ETH on the ETH branch
 * (opened through the raw-ETH zapper), the branch's token otherwise.
 */
export function walletCollateralBalance(branchId: () => BranchId): Web3Value<bigint> {
	return new Web3Value<bigint>({
		label: 'fetch collateral balance',
		every: BLOCK_TIME_MS,
		invalidatedBy: 'balances',
		source: () => {
			const account = wallet.address;
			const branch = branchId();
			return account
				? {
						key: ['balance', 'collateral', branch, account],
						read: () => readCollateralBalance(branch, account)
					}
				: null;
		}
	});
}

/** An account's ETH, wstETH, rETH, BOLD and LQTY, for the account page; null while there is no account */
export function accountTokenBalances(
	account: () => Address | null
): Web3Value<Awaited<ReturnType<typeof readTokenBalances>>> {
	return new Web3Value({
		label: 'load token balances',
		invalidatedBy: 'balances',
		retry: true,
		source: () => {
			const shown = account();
			return shown ? { key: ['tokenBalances', shown], read: () => readTokenBalances(shown) } : null;
		}
	});
}
