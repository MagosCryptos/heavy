/**
 * A read that brought no value for a reason the layer finds, not one the
 * node, the contract or the reader said. The layer holds no sentence for a
 * user: `reason` is what the app words, and `message` says the case for a log
 *
 * - `nothingAsked`: a value was asked for (`freshValue()`, `loadedValue()`)
 *   while its `of` returns nothing to read
 * - `answeredAtAnotherBlock`: the node answered at another block than the one
 *   it was asked at, each time it was asked
 * - `headNotABlock`: the head the node reported is a block still being built
 * - `unanswered`: a request ended and handed back no answer for the call
 *
 * Two more ends of a read are no error of the layer's but the platform's
 * own, a `DOMException` told by its `name`, as `AbortSignal.timeout()` and
 * `abort()` make them: `TimeoutError` for a read that did not settle in the
 * time the layer was told, and `AbortError` for one replaced by a newer read,
 * stopped, or whose value was forgotten while it was waited for. Each is
 * also the reason the read's signal is aborted with, so a reader that hands
 * the signal to `fetch` is rejected with it
 */
export class Web3ReadError extends Error {
	readonly reason: 'nothingAsked' | 'answeredAtAnotherBlock' | 'headNotABlock' | 'unanswered';

	constructor(reason: Web3ReadError['reason'], message: string) {
		super(message);
		this.name = 'Web3ReadError';
		this.reason = reason;
	}
}
