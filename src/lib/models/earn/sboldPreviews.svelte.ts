// What the sBOLD vault would give or take for an amount typed on its page.
// Create during component initialisation.

import { previewSboldDeposit, previewSboldRedeem } from '#lib/internals/sbold/vault.js';
import { derivedQuery } from '#lib/utils/reactive/web3Query.svelte.js';

/** What the vault gives for a deposit of this much BOLD; read while the amount is more than 0 */
export function sboldDepositPreview(amount: () => bigint) {
	return derivedQuery(
		() => {
			const boldAmount = amount();
			return boldAmount > 0n
				? { key: ['sboldDepositPreview', boldAmount], read: () => previewSboldDeposit(boldAmount) }
				: null;
		},
		{
			label: 'preview sBOLD deposit',
			debounce: true,
			keepWhileLoading: true,
			forgetUnshown: true
		}
	);
}

/** What the vault gives back for redeeming this much sBOLD; read while the amount is more than 0 */
export function sboldRedeemPreview(amount: () => bigint) {
	return derivedQuery(
		() => {
			const sboldAmount = amount();
			return sboldAmount > 0n
				? { key: ['sboldRedeemPreview', sboldAmount], read: () => previewSboldRedeem(sboldAmount) }
				: null;
		},
		{
			label: 'preview sBOLD redeem',
			debounce: true,
			keepWhileLoading: true,
			forgetUnshown: true
		}
	);
}
