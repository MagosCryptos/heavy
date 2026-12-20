// What the pages and components may know of the deployment they run in: its
// branches and which optional parts are on. The rest of the environment
// (contract addresses, URLs, keys) stays in internals/web3/env.ts, and a page
// that needs a value from it asks a state object or another model.

import { YBOLD_URL } from '#lib/internals/web3/env.js';
import { httpsUrl } from '#lib/utils/safeUrl.js';

export {
	BRANCHES,
	findBranch,
	isWethBranch,
	payoutSymbol,
	isSboldEnabled,
	isYboldEnabled,
	isLegacyCheckEnabled
} from '#lib/internals/web3/env.js';

/**
 * Where a yBOLD link goes: the Liquity API's link when it is https, otherwise
 * the configured Yearn page
 */
export function yboldLink(apiLink: string | null | undefined): string {
	return httpsUrl(apiLink) ?? YBOLD_URL;
}
