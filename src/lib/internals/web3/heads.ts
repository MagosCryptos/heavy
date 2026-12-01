// The chain's new blocks as the RPC pushes them over its WebSocket
// (`eth_subscribe` to `newHeads`), for the chain-head state object. The app's one
// subscription so far, a pilot: the footer shows the number, and nothing
// reads it.

import { createPublicClient, webSocket } from 'viem';
import { chain } from './config.js';

/**
 * Calls `onHead` with each new block's number as it is pushed, and `onError`
 * when the subscription can't be made or the socket closes. viem's own
 * reconnect is off: a failure is final here, and the state object decides when to
 * subscribe again, so two schedules of retries never run at once. Returns
 * the stop, which closes the socket.
 */
export function watchHeads(
	url: string,
	onHead: (blockNumber: bigint) => void,
	onError: (error: Error) => void
): () => void {
	const client = createPublicClient({ chain, transport: webSocket(url, { reconnect: false }) });
	let failed = false;
	// On a WebSocket transport viem subscribes (newHeads) instead of polling
	const unwatch = client.watchBlockNumber({
		onBlockNumber: (blockNumber) => onHead(blockNumber),
		onError: (error) => {
			failed = true;
			onError(error);
		}
	});
	return () => {
		unwatch();
		// A failed socket is closed and gone; asking for it would open another
		if (failed) return;
		void client.transport.getRpcClient().then(
			(socket) => socket.close(),
			() => undefined
		);
	};
}
