// What the sBOLD vault would give or take for an amount typed on its page.
// Create during component initialisation.

import { previewSboldDeposit, previewSboldRedeem } from '#lib/internals/sbold/vault.js';
import { Web3Value } from '#lib/query/index.js';

/** What the vault gives for a deposit of this much BOLD; read while the amount is more than 0 */
export function sboldDepositPreview(amount: () => bigint) {
	return new Web3Value({
		label: 'preview sBOLD deposit',
		debounce: true,
		keepWhileLoading: true,
		forgetUnshown: true,
		retry: true,
		source: () => {
			const boldAmount = amount();
			return boldAmount > 0n
				? { key: ['sboldDepositPreview', boldAmount], read: () => previewSboldDeposit(boldAmount) }
				: null;
		}
	});
}

/** What the vault gives back for redeeming this much sBOLD; read while the amount is more than 0 */
export function sboldRedeemPreview(amount: () => bigint) {
	return new Web3Value({
		label: 'preview sBOLD redeem',
		debounce: true,
		keepWhileLoading: true,
		forgetUnshown: true,
		retry: true,
		source: () => {
			const sboldAmount = amount();
			return sboldAmount > 0n
				? { key: ['sboldRedeemPreview', sboldAmount], read: () => previewSboldRedeem(sboldAmount) }
				: null;
		}
	});
}
