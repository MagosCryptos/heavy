// What the wallet still has in Liquity V1, for the two banners that point it
// out. Create during component initialisation.

import { readV1StabilityPoolLqtyGain, readV1Stake } from '#lib/internals/legacy/v1.js';
import { walletResource } from './walletResource.svelte.js';

/** Below this much unclaimed LQTY, the V1 Stability Pool banner stays hidden, as upstream */
export const V1_SP_LQTY_GAIN_THRESHOLD = 1000n * 10n ** 18n;

/** LQTY the wallet has staked in V1 */
export function walletV1Stake() {
	return walletResource('v1Stake', 'read V1 LQTY stake', readV1Stake);
}

/** LQTY the wallet's V1 Stability Pool deposit earned and has not claimed */
export function walletV1StabilityPoolGain() {
	return walletResource(
		'v1StabilityPoolLqtyGain',
		'read V1 Stability Pool LQTY gain',
		readV1StabilityPoolLqtyGain
	);
}
