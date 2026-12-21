// What the RPC has been doing, as seen by the app's own reads. The read
// transport reports here (readTransport in config.ts), and the RPC health
// state object (state/rpcHealth) listens, so the data layer doesn't import a state object
// and the state object needn't poll the node to learn what every read already says:
// a request that came back is proof the RPC is up, and one that couldn't be
// sent, timed out or was refused is a reason to ask it.

import {
	BaseError,
	HttpRequestError,
	RpcError,
	RpcRequestError,
	TimeoutError,
	type Transport
} from 'viem';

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

/** A request could not be delivered, got no answer in time or was refused, with every retry and fallback spent */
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

/** Calls `listener` whenever the RPC leaves a request unanswered. Returns the unsubscribe. */
export function subscribeRpcFailures(listener: Listener): () => void {
	failureListeners.add(listener);
	return () => {
		failureListeners.delete(listener);
	};
}

// The codes of a rate limit that comes with HTTP 200: JSON-RPC's own,
// QuickNode's, and the HTTP status's number (as viem's retry reads them)
const RATE_LIMIT_CODES = [-32005, -32007, 429];

/**
 * Whether the provider turned a request away (a rate limit, a key it does not
 * take, no backend) in the words of an answer: a JSON-RPC error under an HTTP
 * error status, which viem puts on its RpcRequestError, or with a rate limit's
 * code.
 */
function isRefusal(error: unknown): boolean {
	const refused = error instanceof BaseError && error.walk((e) => e instanceof RpcRequestError);
	return (
		refused instanceof RpcRequestError &&
		(refused.status !== undefined || RATE_LIMIT_CODES.includes(refused.code))
	);
}

/**
 * Left unanswered: no connection, an HTTP error status, no reply in time, or a
 * refusal. The health check says whether the RPC is down.
 */
function isUnanswered(error: unknown): boolean {
	return error instanceof HttpRequestError || error instanceof TimeoutError || isRefusal(error);
}

/** A node that returned a JSON-RPC error of its own (a revert, a bad parameter) is up */
function isNodeError(error: unknown): boolean {
	return error instanceof RpcError || error instanceof RpcRequestError;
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
					if (isUnanswered(error)) reportRpcFailed();
					else if (isNodeError(error)) reportRpcAnswered();
					throw error;
				}
			}) as typeof inner.request
		};
	};
}
