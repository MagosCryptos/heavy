// The chain's latest block, as the RPC pushes it over its WebSocket
// (`PUBLIC_CHAIN_WS_URL`, internals/web3/heads.ts), for the footer and for
// the web3state layer, whose reads follow it: a Web3Subscription
// (src/lib/web3state/CLAUDE.md), the app's one. Started by the root layout;
// with no socket configured it does nothing, and the layer asks for the head
// itself, once a block, as it does while the reads go to a user's own RPC.

import { watchHeads } from '#lib/internals/web3/index.js';
import { CHAIN_CONFIG, CHAIN_WS_URL, DEFAULT_RPC_URL } from '#lib/internals/web3/env.js';
import { chainHeadSeen, Web3Subscription } from '#lib/web3state/index.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

// Three blocks with no head: the socket is open but dead
const HEAD_SILENCE_MS = 3 * BLOCK_TIME_MS;

class ChainHead {
	#heads = new Web3Subscription<bigint>({
		label: 'follow the chain head',
		silenceMs: HEAD_SILENCE_MS,
		// Each head is the layer's beat too: everything shown is read as the
		// block lands, at that block (src/lib/web3state/CLAUDE.md)
		open: (push, fail) =>
			watchHeads(
				CHAIN_WS_URL,
				(head) => {
					push(head.number);
					// The heads are the build's RPC's. A user's own can be seconds
					// behind it: asked for each block as it lands there, it fails
					// every read, where asked for its own head it answers
					if (CHAIN_CONFIG.rpcUrl !== DEFAULT_RPC_URL) return;
					chainHeadSeen({ chainId: CHAIN_CONFIG.id, ...head });
				},
				fail
			)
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

export const chainHead = new ChainHead();
