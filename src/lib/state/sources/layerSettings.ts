// Everything the app tells the web3state layer, in one object, which the
// root layout hands it once, as the app starts (`configure(LAYER_SETTINGS)`),
// before anything is shown or sent: the app's pace, the config it reaches
// the chain through and the chain it reads, who signs, the protocol's errors,
// and what every flow shares. Nothing else of the app tells the layer
// anything, and a test that mounts a page tells it the same.

import { WEB3STATE_TIMINGS } from '#lib/utils/timing.js';
import { FLOW_SETTINGS } from '../transactions/flowSettings.js';
import { SEND_ERRORS, SIGNER_SETTINGS } from '../transactions/sendSettings.js';
import { CHAIN_SETTINGS, READ_CONFIG } from './chainSettings.js';

export const LAYER_SETTINGS = {
	...WEB3STATE_TIMINGS,
	wagmi: READ_CONFIG,
	chain: CHAIN_SETTINGS,
	signer: SIGNER_SETTINGS,
	errors: SEND_ERRORS,
	flows: FLOW_SETTINGS
};
