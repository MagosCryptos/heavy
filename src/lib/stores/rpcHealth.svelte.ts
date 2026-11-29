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
import { poll } from '#lib/utils/reactive/poll.js';
import { driveBlockClock } from '#lib/utils/reactive/blockClock.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { createSequenceGuard } from '#lib/utils/reactive/sequenceGuard.js';

// A request that fails to reach the RPC asks for a check, but not when one has
// just run: an outage fails every read, and each would ask
const CHECK_SPACING_MS = 5000;

class RpcHealthStore {
	isDown = $state(false);
	lastBlockNumber = $state<bigint | null>(null);
	loading = $state(false);
	error = $state<Error | null>(null);
	lastUpdated = $state<Date | null>(null);

	// A slower earlier poll that settles after a newer one is ignored, so a
	// stale result can't clobber fresh isDown/error state when a request
	// outlives the interval.
	#checks = createSequenceGuard();

	#checkedAt = 0;

	/**
	 * Check RPC health by fetching the current block number
	 */
	async checkRpcHealth(): Promise<void> {
		const check = this.#checks.next();
		this.#checkedAt = Date.now();
		this.loading = true;
		try {
			const blockNumber = await getBlockNumber(wagmiConfig);
			if (!this.#checks.isCurrent(check)) return;
			this.lastBlockNumber = blockNumber;
			this.lastUpdated = new Date();
			this.error = null;
			this.isDown = false;
		} catch (e) {
			if (!this.#checks.isCurrent(check)) return;
			// Keep the previous block number; flag the transport as down
			this.error = e instanceof Error ? e : new Error('RPC connection error');
			this.isDown = true;
			console.error('RPC health check failed:', e);
		} finally {
			if (this.#checks.isCurrent(check)) this.loading = false;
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
		// SPIKE: the block clock reads the block number on its beat. Its answer
		// spares this store's own check, as any read's does
		const undoClock = driveBlockClock(() => getBlockNumber(wagmiConfig));

		const stopAnswers = subscribeRpcAnswers(() => {
			if (!this.isDown) return;
			this.isDown = false;
			this.error = null;
		});
		const stopFailures = subscribeRpcFailures(() => {
			if (this.loading || Date.now() - this.#checkedAt < CHECK_SPACING_MS) return;
			this.checkRpcHealth();
		});

		// Set up interval, paused while the tab is hidden
		const stopPolling = poll(() => {
			const answeredAt = lastRpcAnswerAt();
			if (answeredAt !== null && Date.now() - answeredAt < BLOCK_TIME_MS) return;
			this.checkRpcHealth();
		}, BLOCK_TIME_MS);

		// Return cleanup function
		return () => {
			undoClock();
			stopAnswers();
			stopFailures();
			stopPolling();
		};
	}
}

// Export singleton instance
export const rpcHealth = new RpcHealthStore();
