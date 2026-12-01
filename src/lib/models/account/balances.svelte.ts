// The balances the pages read: the connected wallet's (null with no wallet,
// read once a block while a page shows them, since a transfer from elsewhere
// changes them, and after a transaction) and, for the account page, any
// account's. Create during component initialisation.

import { wallet } from '#lib/stores/index.js';
import {
	readBoldBalance,
	readCollateralBalance,
	readLqtyBalance,
	readTokenBalances
} from '#lib/internals/web3/index.js';
import { Web3Value } from '#lib/query/index.js';
import type { Address, BranchId } from '#lib/types/index.js';

/** The wallet's BOLD balance */
export function walletBoldBalance() {
	return new Web3Value({
		label: 'fetch BOLD balance',
		read: readBoldBalance,
		of: () => (wallet.address ? [wallet.address] : null)
	});
}

/** The wallet's LQTY balance */
export function walletLqtyBalance() {
	return new Web3Value({
		label: 'fetch LQTY balance',
		read: readLqtyBalance,
		of: () => (wallet.address ? [wallet.address] : null)
	});
}

/**
 * The wallet's balance of a branch's collateral: native ETH on the ETH branch
 * (opened through the raw-ETH zapper), the branch's token otherwise.
 */
export function walletCollateralBalance(branchId: () => BranchId) {
	return new Web3Value({
		label: 'fetch collateral balance',
		read: readCollateralBalance,
		of: () => (wallet.address ? [branchId(), wallet.address] : null)
	});
}

/** An account's ETH, wstETH, rETH, BOLD and LQTY, for the account page; null while there is no account */
export function accountTokenBalances(account: () => Address | null) {
	return new Web3Value({
		label: 'load token balances',
		read: readTokenBalances,
		of: () => {
			const shown = account();
			return shown ? [shown] : null;
		}
	});
}
