// What the wallet still has in Liquity V1, for the two banners that point it
// out. Create during component initialisation.

import { readV1StabilityPoolLqtyGain, readV1Stake } from '#lib/internals/legacy/v1.js';
import { wallet } from '#lib/state/index.js';
import { Web3Value } from '#lib/web3state/index.js';

/** Below this much unclaimed LQTY, the V1 Stability Pool banner stays hidden, as upstream */
export const V1_SP_LQTY_GAIN_THRESHOLD = 1000n * 10n ** 18n;

/** LQTY the wallet has staked in V1 */
export function valueOfWalletV1Stake(): Web3Value<bigint> {
	return new Web3Value({
		label: 'read V1 LQTY stake',
		read: readV1Stake,
		of: () => (wallet.address ? [wallet.address] : null)
	});
}

/** LQTY the wallet's V1 Stability Pool deposit earned and has not claimed */
export function valueOfWalletV1StabilityPoolGain(): Web3Value<bigint> {
	return new Web3Value({
		label: 'read V1 Stability Pool LQTY gain',
		read: readV1StabilityPoolLqtyGain,
		of: () => (wallet.address ? [wallet.address] : null)
	});
}
