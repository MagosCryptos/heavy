// What the sBOLD vault would give or take for an amount typed on its page.
// Create during component initialisation.

import {
	previewSboldDeposit,
	previewSboldRedeem,
	type SboldDepositPreview,
	type SboldRedeemPreview
} from '#lib/internals/sbold/vault.js';
import { Web3Value } from '#lib/web3state/index.js';

/** What the vault gives for a deposit of this much BOLD; read while the amount is more than 0 */
export function valueOfSboldDepositPreview(
	amount: () => bigint
): Web3Value<SboldDepositPreview | null> {
	return new Web3Value({
		label: 'preview sBOLD deposit',
		debounce: true,
		keepWhileLoading: true,
		forgetUnshown: true,
		read: previewSboldDeposit,
		of: () => {
			const boldAmount = amount();
			return boldAmount > 0n ? [boldAmount] : null;
		}
	});
}

/** What the vault gives back for redeeming this much sBOLD; read while the amount is more than 0 */
export function valueOfSboldRedeemPreview(
	amount: () => bigint
): Web3Value<SboldRedeemPreview | null> {
	return new Web3Value({
		label: 'preview sBOLD redeem',
		debounce: true,
		keepWhileLoading: true,
		forgetUnshown: true,
		read: previewSboldRedeem,
		of: () => {
			const sboldAmount = amount();
			return sboldAmount > 0n ? [sboldAmount] : null;
		}
	});
}
