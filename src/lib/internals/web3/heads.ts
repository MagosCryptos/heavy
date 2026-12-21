// The chain's new blocks as the RPC pushes them over its WebSocket
// (`eth_subscribe` to `newHeads`), for the chain-head state object, the app's one
// subscription: the footer shows the number, and the web3state layer reads
// everything on screen at each head, as it comes (`chainHeadSeen`).

import { createPublicClient, hexToBigInt, webSocket, type Hex } from 'viem';
import { chain } from './config.js';

/**
 * Calls `onHead` with each new block's number and hash as it is pushed, and
 * `onError` when the subscription can't be made or the socket closes. viem's own
 * reconnect is off: a failure is final here, and the state object decides when to
 * subscribe again, so two schedules of retries never run at once. Returns
 * the stop, which closes the socket.
 */
export function watchHeads(
	url: string,
	onHead: (head: { number: bigint; hash: Hex }) => void,
	onError: (error: Error) => void
): () => void {
	const client = createPublicClient({ chain, transport: webSocket(url, { reconnect: false }) });
	let failed = false;
	let watching = true;
	let unsubscribe: () => unknown = () => undefined;
	const fail = (error: Error) => {
		failed = true;
		onError(error);
	};
	// The subscription itself, where viem's watchBlockNumber over it hands on
	// the number alone: a head comes with its hash, which says which block of
	// that number it is
	client.transport
		.subscribe({
			params: ['newHeads'],
			onData: (data: { result?: { number?: Hex; hash?: Hex } }) => {
				const head = data.result;
				if (!watching || !head?.number || !head.hash) return;
				onHead({ number: hexToBigInt(head.number), hash: head.hash });
			},
			onError: fail
		})
		.then((subscription) => {
			unsubscribe = subscription.unsubscribe;
			if (!watching) void Promise.resolve(unsubscribe()).catch(() => undefined);
		}, fail);
	return () => {
		watching = false;
		void Promise.resolve()
			.then(() => unsubscribe())
			.catch(() => undefined);
		// A failed socket is closed and gone; asking for it would open another
		if (failed) return;
		void client.transport.getRpcClient().then(
			(socket) => socket.close(),
			() => undefined
		);
	};
}
