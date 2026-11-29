// The chain's latest block, as the RPC pushes it over its WebSocket
// (`PUBLIC_CHAIN_WS_URL`, internals/web3/heads.ts), for the footer: a
// Web3Subscription (src/lib/query/CLAUDE.md), the app's one. Started by the
// root layout; with no socket configured it does nothing.

import { watchHeads } from '#lib/internals/web3/index.js';
import { CHAIN_WS_URL } from '#lib/internals/web3/env.js';
import { Web3Subscription } from '#lib/query/index.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

// Three blocks with no head: the socket is open but dead
const HEAD_SILENCE_MS = 3 * BLOCK_TIME_MS;

class ChainHeadStore {
	#heads = new Web3Subscription<bigint>({
		label: 'follow the chain head',
		silenceMs: HEAD_SILENCE_MS,
		open: (push, fail) => watchHeads(CHAIN_WS_URL, push, fail)
	});

	/** The latest block's number; null until one is pushed, and while the subscription is down */
	get blockNumber(): bigint | null {
		return this.#heads.current;
	}

	/** Subscribe until the returned stop; nothing when the build has no socket */
	start(): () => void {
		return CHAIN_WS_URL ? this.#heads.start() : () => {};
	}
}

export const chainHead = new ChainHeadStore();
