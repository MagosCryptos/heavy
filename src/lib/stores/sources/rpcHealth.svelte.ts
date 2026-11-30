// RPC health indicator store. A failed getBlockNumber check flips isDown and a
// successful one clears it (upstream rpc-indicator parity, every 10s), but the
// app's own reads say most of what the check would: one that came back clears
// isDown and spares the check, and one that could not reach the RPC asks for
// a check at once (web3/rpcStatus.ts)

import { getBlockNumber } from '@wagmi/core';
import { wagmiConfig } from '#lib/internals/web3/index.js';
import {
	lastRpcAnswerAt,
	subscribeRpcAnswers,
	subscribeRpcFailures
} from '#lib/internals/web3/rpcStatus.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { everyBlock } from '#lib/query/index.js';

// A request that fails to reach the RPC asks for a check, but not when one has
// just run: an outage fails every read, and each would ask
const CHECK_SPACING_MS = 5000;

class RpcHealthStore {
	isDown = $state(false);
	lastBlockNumber = $state<bigint | null>(null);
	error = $state<Error | null>(null);
	lastUpdated = $state<Date | null>(null);

	/** The latest check is in progress */
	loading = $state(false);

	// Which check is the latest: a slower earlier one that settles after a
	// newer one is ignored, so a stale result can't clobber fresh isDown/error
	// state when a request outlives the interval. A check, not a value: it has
	// no key, and what the app's other reads report changes its state too.
	#latest = 0;
	#checkedAt = 0;

	/**
	 * Check RPC health by fetching the current block number. Resolves once the
	 * check has settled, the latest or not.
	 */
	async checkRpcHealth(): Promise<void> {
		this.#checkedAt = Date.now();
		const check = ++this.#latest;
		this.loading = true;
		try {
			const blockNumber = await getBlockNumber(wagmiConfig);
			if (check !== this.#latest) return;
			this.lastBlockNumber = blockNumber;
			this.lastUpdated = new Date();
			this.error = null;
			this.isDown = false;
		} catch (e) {
			if (check !== this.#latest) return;
			// Keep the previous block number; flag the transport as down
			this.error = e instanceof Error ? e : new Error('RPC connection error');
			this.isDown = true;
			console.error('RPC health check failed:', e);
		} finally {
			if (check === this.#latest) this.loading = false;
		}
	}

	/**
	 * Check the RPC's health again once a block (upstream checks every 10 s,
	 * but the block number it reads moves every 12). A tick is skipped when
	 * the RPC has answered something within the block.
	 */
	startAutoRefresh(): () => void {
		// Check immediately
		this.checkRpcHealth();

		const stopAnswers = subscribeRpcAnswers(() => {
			if (!this.isDown) return;
			this.isDown = false;
			this.error = null;
		});
		const stopFailures = subscribeRpcFailures(() => {
			if (this.loading || Date.now() - this.#checkedAt < CHECK_SPACING_MS) return;
			this.checkRpcHealth();
		});

		// On the block clock's beat, with everything else read once a block
		const stopPolling = everyBlock(() => {
			const answeredAt = lastRpcAnswerAt();
			if (answeredAt !== null && Date.now() - answeredAt < BLOCK_TIME_MS) return;
			this.checkRpcHealth();
		});

		// Return cleanup function
		return () => {
			stopAnswers();
			stopFailures();
			stopPolling();
		};
	}
}

// Export singleton instance
export const rpcHealth = new RpcHealthStore();
