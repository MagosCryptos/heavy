// What the chain answered each call with, kept by the call itself: the
// contract, the function and the arguments are the key, so nobody names one,
// and two readers that make the same call are answered by one request. A
// request to the subgraph or an API is kept the same way, by what it asks
// (`sharedRequest`). An
// answer is the chain's for one block: after the block time, a block's beat,
// a transaction, a drop of terms or the start of a flow (`chainMoved`), the
// call is sent again. One older than the block time is let go of as the next
// call is asked, so what is kept is what was asked within a block.
// A reader stays the async function it is, and whoever calls it, a value a
// page shows or a flow, is answered from here.

import { hashKey, type CacheKey } from './cache.svelte.js';
import { blockTimeOf } from './config.js';
import { changeCount } from './invalidation.js';
import { askHeadAnew, chainId, minedFloor, type Block } from './position.js';
import { inThisTurn, thisTurn } from './turn.js';
import { Web3ReadError } from './web3ReadError.js';

/** How one call of a batch ended, as viem's `multicall` reports it where failures are allowed */
export type CallOutcome<T> = { status: 'success'; result: T } | { status: 'failure'; error: Error };

// An answer, or the request for one in progress: when it was asked for, in
// which turn (turn.ts), and at what count of invalidations and drops
interface Answer {
	at: number;
	turn: number;
	changes: number;
	outcome: Promise<unknown>;
}

// The answers of calls, each made at a block (its pin's, part of its key),
// and of the requests that name none (`sharedRequest`), each in the order
// they were asked for
const answers = new Map<string, Answer>();
const requests = new Map<string, Answer>();

/**
 * The chain may hold something else now: a block has passed, or a flow is
 * about to act on what it reads. Nothing asked before this turn answers a
 * call made after it, a request still in progress included, and the next
 * call of the chain asks for its head again, unless one was asked for or
 * learnt in this turn (position.ts): what was asked in it is the chain as it
 * is now.
 */
export function chainMoved(): void {
	forgetEarlier(answers);
	forgetEarlier(requests);
	askHeadAnew();
}

/**
 * A block has passed (the block clock beats for it): a request that names no
 * block is asked anew. A call is made at a block, which its key names, and
 * what it was answered with there still answers it.
 */
export function blockPassed(): void {
	forgetEarlier(requests);
}

// What was asked before this turn: what was asked in it is of the chain as
// it is now, so asked anew twice in one turn, the calls and requests of the
// turn are sent once
function forgetEarlier(kept: Map<string, Answer>) {
	for (const [hash, answer] of kept) if (!inThisTurn(answer.turn)) kept.delete(hash);
}

// Asked for a block's time ago, it answers nobody: a block of the chain the
// app reads, one age for all that is kept, since the oldest are let go first
function outlived(answer: Answer, now: number): boolean {
	return now - answer.at >= blockTimeOf(chainId());
}

// The oldest come first. At each block a page's calls are other calls (the
// key names the block), so what no call can ask for again would pile up for
// as long as the page is open
function forgetOutlived(kept: Map<string, Answer>, now: number) {
	for (const [hash, answer] of kept) {
		if (!outlived(answer, now)) return;
		kept.delete(hash);
	}
}

/** Forgets every answer and request, this turn's too: a test's chain starts over (`emptyCache`) */
export function forgetAnswers(): void {
	answers.clear();
	requests.clear();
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
	return share(answers, calls, send);
}

function share<T>(
	kept: Map<string, Answer>,
	calls: readonly CacheKey[],
	send: (unanswered: number[]) => Promise<readonly CallOutcome<T>[]>
): Promise<T>[] {
	const now = Date.now();
	const changes = changeCount();
	const unanswered: number[] = [];
	const waiting: { resolve: (value: T) => void; reject: (thrown: unknown) => void }[] = [];
	forgetOutlived(kept, now);

	const outcomes = calls.map((call, index) => {
		const hash = hashKey(call);
		const held = kept.get(hash);
		if (held && held.changes === changes && !outlived(held, now)) {
			return held.outcome as Promise<T>;
		}
		const outcome = new Promise<T>((resolve, reject) => {
			unanswered.push(index);
			waiting.push({ resolve, reject });
		});
		const answer: Answer = { at: now, turn: thisTurn(), changes, outcome };
		// Asked for again, it is the newest: set over the one held, it would keep that one's place
		kept.delete(hash);
		kept.set(hash, answer);
		outcome.catch(() => {
			if (kept.get(hash) === answer) kept.delete(hash);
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
					else
						each.reject(end?.error ?? new Web3ReadError('unanswered', 'The call was not answered'));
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

// A source that has not reached the floor yet is asked again this often,
// for up to a block's time: an indexer follows the chain a moment behind it
const BEHIND_WAIT_MS = 1_000;

/**
 * A request that is no call of a contract (a subgraph query, an API's JSON),
 * answered by the request itself as a call is: `request` says what is asked
 * (the query and its variables, the URL), and whoever asks the same within
 * the block, on the chain the app reads, shares one answer.
 *
 * A call is made at the block a transaction of the app's was mined in, or a
 * later one. A source that is no node of the chain can't be made to: it is
 * told that block (`floor`: `minedFloor`, null with none yet), for `send` to
 * name in what it asks (The Graph: `block: { number_gte }`), so that an
 * answer from before the transaction is refused where it is made. `behind`
 * says of what `send` threw whether the source has not reached the floor
 * yet: it is then asked again, once a second for up to a block's time, and
 * whoever asked is kept waiting, not handed that as a failure. The floor is
 * part of what the request is, so one made after a later transaction is
 * another request.
 */
export function sharedRequest<T>(
	request: CacheKey,
	send: (at: { floor: Block | null }) => Promise<T>,
	behind?: (thrown: unknown) => boolean
): Promise<T> {
	const chain = chainId();
	const floor = minedFloor(chain);
	return share<T>(requests, [['request', chain, request, floor?.number ?? null]], async () => {
		const deadline = Date.now() + blockTimeOf(chain);
		for (;;) {
			try {
				return [{ status: 'success', result: await send({ floor }) }];
			} catch (thrown) {
				if (!behind?.(thrown) || Date.now() >= deadline) throw thrown;
			}
			await new Promise((resolve) => setTimeout(resolve, BEHIND_WAIT_MS));
		}
	})[0]!;
}
