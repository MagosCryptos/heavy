// The chain's latest block, as the RPC pushes it over its WebSocket
// (`PUBLIC_CHAIN_WS_URL`, internals/web3/heads.ts), for the footer. A pushed
// value, not a read, so not a Web3Query (src/lib/query/CLAUDE.md): it is the
// app's one subscription, a pilot, and nothing reads the number but the
// footer. Started by the root layout; with no socket configured it does
// nothing.

import { watchHeads } from '#lib/internals/web3/index.js';
import { CHAIN_WS_URL } from '#lib/internals/web3/env.js';
import { everyBlock } from '#lib/query/index.js';
import { poll } from '#lib/utils/poll.js';
import { BLOCK_TIME_MS, retryDelay } from '#lib/utils/timing.js';

// A socket that stays open but pushes nothing (a browser's WebSocket can't
// tell a dead connection from a quiet one) is given up on after three blocks
const HEAD_SILENCE_MS = 3 * BLOCK_TIME_MS;

class ChainHeadStore {
	/** The latest block's number; null until one is pushed, and while the subscription is down */
	blockNumber = $state<bigint | null>(null);

	// Which subscription is the current one: a head or an error from one
	// stopped since is dropped
	#subscription = 0;
	#stopWatch: (() => void) | undefined;
	#stopRetry: (() => void) | undefined;
	// When the latest head came, or the subscription was made
	#heardAt = 0;
	// Failures in a row: the first is logged, and each waits longer
	#failures = 0;

	/**
	 * Subscribe until the returned stop. A failure, or three blocks with no
	 * head, hides the number and subscribes again at `retryDelay` (5, 15, 45
	 * s, then every minute) while the tab is visible.
	 */
	start(): () => void {
		if (!CHAIN_WS_URL) return () => {};
		this.#subscribe();
		const stopBeat = everyBlock(() => {
			if (this.#stopWatch && Date.now() - this.#heardAt >= HEAD_SILENCE_MS) {
				this.#fail(new Error(`no new block in ${HEAD_SILENCE_MS / 1000} s`));
			}
		});
		return () => {
			stopBeat();
			this.#unsubscribe();
			this.#stopRetry?.();
			this.#stopRetry = undefined;
			this.#failures = 0;
			this.blockNumber = null;
		};
	}

	#subscribe() {
		const subscription = ++this.#subscription;
		this.#heardAt = Date.now();
		const stop = watchHeads(
			CHAIN_WS_URL,
			(blockNumber) => {
				if (subscription !== this.#subscription) return;
				this.#heardAt = Date.now();
				this.#failures = 0;
				this.blockNumber = blockNumber;
			},
			(error) => {
				if (subscription === this.#subscription) this.#fail(error);
			}
		);
		// It failed as it started, and has been given up on already
		if (subscription !== this.#subscription) stop();
		else this.#stopWatch = stop;
	}

	#unsubscribe() {
		this.#subscription++;
		const stop = this.#stopWatch;
		this.#stopWatch = undefined;
		stop?.();
	}

	#fail(error: Error) {
		this.#unsubscribe();
		this.blockNumber = null;
		if (this.#failures === 0) console.error('Failed to follow the chain head:', error);
		this.#failures++;
		// poll waits for a hidden tab to show; its first tick is the retry
		this.#stopRetry = poll(() => {
			this.#stopRetry?.();
			this.#stopRetry = undefined;
			this.#subscribe();
		}, retryDelay(this.#failures));
	}
}

export const chainHead = new ChainHeadStore();
