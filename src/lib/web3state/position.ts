// Where the reads are: the chain the app reads, which the app tells the
// layer once (`configure({ chain })`; Ethereum's until it does). It is part
// of every key, a call's and
// a value's, so what was read on one chain is never the answer on another:
// an app that turns to another chain finds every value as one never read,
// and the one it left as it was on a turn back.

import { config } from './config.js';

/** The chain the app reads, told once (`configure({ chain })`) */
export interface Web3ChainSettings {
	/**
	 * The id of the chain a call that names none is sent to. Tracked as a
	 * $derived is: a value is kept under it, so one that reads state (an app
	 * of several chains) turns every value shown to the chain it returns
	 */
	id: () => number;
}

/** The chain the reads are on now */
export function chainId(): number {
	return config.chain.id();
}
