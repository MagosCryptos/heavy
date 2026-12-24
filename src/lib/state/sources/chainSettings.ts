// The chain the app reads and how the web3state layer reaches it, which the
// root layout tells the layer once, as the app starts (`LAYER_SETTINGS`,
// `layerSettings.ts`): every call a reader makes goes through that config, is sent to
// that chain and kept under it, and so is every value. No reader, recipe or
// state object hands the layer a config.

import { CHAIN_CONFIG } from '#lib/internals/web3/env.js';
import { wagmiConfig } from '#lib/internals/web3/index.js';
import type { Web3ChainSettings } from '#lib/web3state/index.js';

/** The config every read, simulation and receipt wait goes through (`internals/web3/config.ts`) */
export const READ_CONFIG = wagmiConfig;

export const CHAIN_SETTINGS: Web3ChainSettings = {
	// One chain for the life of the page: the build is made for it
	id: () => CHAIN_CONFIG.id
};
