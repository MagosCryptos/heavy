// RPC health indicator store — polls getBlockNumber every 10s (upstream
// rpc-indicator parity); a failed poll flips isDown, a successful poll
// clears it

import { getBlockNumber } from '@wagmi/core';
import { wagmiConfig } from '#lib/web3/index.js';
import { poll } from '#lib/utils/poll.js';

class RpcHealthStore {
	isDown = $state(false);
	lastBlockNumber = $state<bigint | null>(null);
	loading = $state(false);
	error = $state<Error | null>(null);
	lastUpdated = $state<Date | null>(null);

	// Monotonic id of the most recently issued poll. A slower earlier poll
	// that settles after a newer one is ignored, so a stale result can't
	// clobber fresh isDown/error state when a request outlives the interval.
	private latestSeq = 0;

	/**
	 * Check RPC health by fetching the current block number
	 */
	async checkRpcHealth(): Promise<void> {
		if (typeof window === 'undefined') return;

		const seq = ++this.latestSeq;
		this.loading = true;
		try {
			const blockNumber = await getBlockNumber(wagmiConfig);
			if (seq !== this.latestSeq) return;
			this.lastBlockNumber = blockNumber;
			this.lastUpdated = new Date();
			this.error = null;
			this.isDown = false;
		} catch (e) {
			if (seq !== this.latestSeq) return;
			// Keep the previous block number; flag the transport as down
			this.error = e instanceof Error ? e : new Error('RPC connection error');
			this.isDown = true;
			console.error('RPC health check failed:', e);
		} finally {
			if (seq === this.latestSeq) this.loading = false;
		}
	}

	/**
	 * Start auto-refresh of the health check.
	 * 10s matches upstream's refetch interval; don't go below ~5s, viem
	 * caches block numbers for ~4s.
	 */
	startAutoRefresh(intervalMs = 10000): () => void {
		// Check immediately
		this.checkRpcHealth();

		// Set up interval, paused while the tab is hidden
		const stopPolling = poll(() => {
			this.checkRpcHealth();
		}, intervalMs);

		// Return cleanup function
		return stopPolling;
	}
}

// Export singleton instance
export const rpcHealth = new RpcHealthStore();
