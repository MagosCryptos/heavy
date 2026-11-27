// What the sBOLD vault would give or take for an amount typed on its page.
// Create during component initialisation.

import { previewSboldDeposit, previewSboldRedeem } from '#lib/internals/sbold/vault.js';
import { DerivedResource } from '#lib/utils/reactive/derivedResource.svelte.js';

/** What the vault gives for a deposit of this much BOLD; read while the amount is more than 0 */
export function sboldDepositPreview(amount: () => bigint) {
	return new DerivedResource(
		() => {
			const boldAmount = amount();
			return boldAmount > 0n ? () => previewSboldDeposit(boldAmount) : null;
		},
		{ label: 'preview sBOLD deposit', debounce: true, keepWhileLoading: true }
	);
}

/** What the vault gives back for redeeming this much sBOLD; read while the amount is more than 0 */
export function sboldRedeemPreview(amount: () => bigint) {
	return new DerivedResource(
		() => {
			const sboldAmount = amount();
			return sboldAmount > 0n ? () => previewSboldRedeem(sboldAmount) : null;
		},
		{ label: 'preview sBOLD redeem', debounce: true, keepWhileLoading: true }
	);
}
