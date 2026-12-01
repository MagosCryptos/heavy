// The chain the app reads, which the root layout tells the web3state layer
// once, as the app starts (`configure({ chain })`): every call a reader makes
// is sent to it and kept under it, and so is every value.

import { CHAIN_CONFIG } from '#lib/internals/web3/env.js';
import type { Web3ChainSettings } from '#lib/web3state/index.js';

export const CHAIN_SETTINGS: Web3ChainSettings = {
	// One chain for the life of the page: the build is made for it
	id: () => CHAIN_CONFIG.id
};
