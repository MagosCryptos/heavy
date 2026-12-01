// What the RPC has been doing, as seen by the app's own reads. The read
// transport reports here (readTransport in config.ts), and the RPC health
// state object (state/rpcHealth) listens, so the data layer doesn't import a state object
// and the state object needn't poll the node to learn what every read already says:
// a request that came back is proof the RPC is up, and one that couldn't be
// sent or timed out is a reason to ask it.

import { HttpRequestError, RpcError, RpcRequestError, TimeoutError, type Transport } from 'viem';

type Listener = () => void;

let lastAnswerAt: number | null = null;
const answerListeners = new Set<Listener>();
const failureListeners = new Set<Listener>();

/** When a request last came back from the RPC, even with an error; null before any did */
export function lastRpcAnswerAt(): number | null {
	return lastAnswerAt;
}

/** The RPC answered a request */
export function reportRpcAnswered(): void {
	lastAnswerAt = Date.now();
	for (const listener of answerListeners) listener();
}

/** A request could not be delivered, or got no answer in time, with every retry and fallback spent */
export function reportRpcFailed(): void {
	for (const listener of failureListeners) listener();
}

/** Calls `listener` whenever the RPC answers. Returns the unsubscribe. */
export function subscribeRpcAnswers(listener: Listener): () => void {
	answerListeners.add(listener);
	return () => {
		answerListeners.delete(listener);
	};
}

/** Calls `listener` whenever a request fails to reach the RPC. Returns the unsubscribe. */
export function subscribeRpcFailures(listener: Listener): () => void {
	failureListeners.add(listener);
	return () => {
		failureListeners.delete(listener);
	};
}

/**
 * A node that returned a JSON-RPC error (a revert, a bad parameter) is up. The
 * failures that say it is not are viem's HttpRequestError (no connection, an
 * HTTP error status) and TimeoutError, which are left to the health check.
 */
function nodeAnswered(error: unknown): boolean {
	return error instanceof RpcError || error instanceof RpcRequestError;
}

function isTransportFailure(error: unknown): boolean {
	return error instanceof HttpRequestError || error instanceof TimeoutError;
}

/** `transport`, reporting each request's outcome to this module; the requests are untouched */
export function reportingOutcomes(transport: Transport): Transport {
	return (params) => {
		const inner = transport(params);
		return {
			...inner,
			request: (async (args: never, options: never) => {
				try {
					const result = await inner.request(args, options);
					reportRpcAnswered();
					return result;
				} catch (error) {
					if (nodeAnswered(error)) reportRpcAnswered();
					else if (isTransportFailure(error)) reportRpcFailed();
					throw error;
				}
			}) as typeof inner.request
		};
	};
}
