// What the chain answered each call with, kept by the call itself: the
// contract, the function and the arguments are the key, so nobody names one,
// and two readers that make the same call are answered by one request. A
// request to the subgraph or an API is kept the same way, by what it asks
// (`sharedRequest`). An
// answer is the chain's for one block: after the block time, a block's beat,
// a transaction, a drop of terms or the start of a flow (`chainMoved`), the
// call is sent again.
// A reader stays the async function it is, and whoever calls it, a value a
// page shows or a flow, is answered from here.

import { hashKey, type CacheKey } from './cache.svelte.js';
import { config } from './config.js';
import { changeCount } from './invalidation.js';
import { askHeadAnew, chainId } from './position.js';

/** How one call of a batch ended, as wagmi's `readContracts` reports it */
export type CallOutcome<T> = { status: 'success'; result: T } | { status: 'failure'; error: Error };

// An answer, or the request for one in progress: when it was asked for, and
// at what count of invalidations and drops
interface Answer {
	at: number;
	changes: number;
	outcome: Promise<unknown>;
}

const answers = new Map<string, Answer>();

/**
 * The chain may hold something else now: a block has passed, or a flow is
 * about to act on what it reads. Nothing asked before this answers a call
 * made after it, a request still in progress included, and the next call of
 * the chain asks for its head again (position.ts).
 */
export function chainMoved(): void {
	answers.clear();
	askHeadAnew();
}

/**
 * What each of `calls` is answered with, in order. Those nothing has answered
 * since the chain last moved are handed to `send` by their indexes, all in
 * one go, and it returns how each of them ended, in that order; the rest join
 * the answer held or the request in progress. A call that failed answers
 * nobody else: the next to make it sends it again.
 */
export function shareCalls<T>(
	calls: readonly CacheKey[],
	send: (unanswered: number[]) => Promise<readonly CallOutcome<T>[]>
): Promise<T>[] {
	const now = Date.now();
	const changes = changeCount();
	const unanswered: number[] = [];
	const waiting: { resolve: (value: T) => void; reject: (thrown: unknown) => void }[] = [];

	const outcomes = calls.map((call, index) => {
		const hash = hashKey(call);
		const held = answers.get(hash);
		if (held && held.changes === changes && now - held.at < config.blockTimeMs) {
			return held.outcome as Promise<T>;
		}
		const outcome = new Promise<T>((resolve, reject) => {
			unanswered.push(index);
			waiting.push({ resolve, reject });
		});
		const answer: Answer = { at: now, changes, outcome };
		answers.set(hash, answer);
		outcome.catch(() => {
			if (answers.get(hash) === answer) answers.delete(hash);
		});
		return outcome;
	});

	if (unanswered.length > 0) {
		// One that throws as it starts has failed like any other
		(async () => send(unanswered))().then(
			(ended) => {
				for (const [position, each] of waiting.entries()) {
					const end = ended[position];
					if (end?.status === 'success') each.resolve(end.result);
					else each.reject(end?.error ?? new Error('The call was not answered'));
				}
			},
			// As it was thrown: whoever asked says what a non-Error is
			(thrown: unknown) => {
				for (const each of waiting) each.reject(thrown);
			}
		);
	}
	return outcomes;
}

/**
 * A request that is no call of a contract (a subgraph query, an API's JSON),
 * answered by the request itself as a call is: `request` says what is asked
 * (the query and its variables, the URL), and whoever asks the same within
 * the block, on the chain the app reads, shares one answer.
 */
export function sharedRequest<T>(request: CacheKey, send: () => Promise<T>): Promise<T> {
	return shareCalls<T>([['request', chainId(), request]], async () => [
		{ status: 'success', result: await send() }
	])[0]!;
}
