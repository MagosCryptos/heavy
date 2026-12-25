// One beat for everything read again once a block. Each value ran a timer of
// its own, a block apart but at its own moment, so their reads went out one
// by one; on one beat they go out together, at one block (position.ts).
//
// A beat is a block: one for each block the layer learns of the chain the app
// reads, however it learns it, and never a second for a block already beaten.
// Where heads are pushed (`chainHeadSeen`, which a subscription to new heads
// calls) each is learnt as it lands, and no head is asked for. With none
// pushed for a block's time (no socket, or one late or gone quiet) the timer
// asks for the head, through the config the layer was told, and beats if it
// is a new one. Two clocks, the socket and a timer, once each beat on their
// own, and a block a moment late was read twice. When the head can't be
// asked (the RPC down) the timer beats all the same: what failed is tried
// again on the beat, and what checks the RPC checks it.

import { blockPassed, chainMoved } from './calls.js';
import { blockTimeOf } from './config.js';
import { contain } from './contain.js';
import { poll } from './poll.js';
import { askHeadNow, chainId, floorOf, headPushed, type Block } from './position.js';

const ticks = new Set<() => void>();
// The timer, and the block time it runs at: the chain's the app read as it
// was started, or as it last ticked
let stopTimer: (() => void) | undefined;
let timerMs: number | undefined;

function startTimer() {
	timerMs = blockTimeOf(chainId());
	stopTimer = poll(onTimer, timerMs);
}
// When a head of each chain was last pushed, in ms
const pushedAt = new Map<number, number>();
// The hash of the block each chain was last beaten for
const beaten = new Map<number, string>();

// One that throws is called again at the next beat, and the others at this one
function beat() {
	for (const each of [...ticks]) contain('Failed to do what is due each block:', each);
}

/**
 * Beats for the newest block learnt of `chain` (its floor, position.ts),
 * unless the last beat was for it: the only code that beats for a block. A
 * head pushed or asked for moves the floor, as a head a read asked for and a
 * block a transaction was mined in do, and a node that lags does not, so a
 * block is beaten once, whoever learnt it first. Returns whether it beat.
 */
function newBlock(chain: number): boolean {
	const head = floorOf(chain);
	if (!head || beaten.get(chain) === head.hash) return false;
	beaten.set(chain, head.hash);
	// The pin is at it, and a call's answer is its block's: a request that
	// names no block, made before this turn, is asked anew
	blockPassed();
	beat();
	return true;
}

// No block could be learnt: the beat comes all the same, and its calls ask
// for the head themselves
function blindBeat() {
	chainMoved();
	beat();
}

// Where no head was pushed for a block's time, the head is asked for
function onTimer() {
	const chain = chainId();
	// The app has turned to a chain of another block time, or was told
	// another: the timer goes by it from this tick on. Until 2026-12-25 it
	// kept the one it was started with
	if (stopTimer && blockTimeOf(chain) !== timerMs) {
		stopTimer();
		startTimer();
	}
	// Learnt while nothing beat for it: pushed while the tab was hidden,
	// asked for by a read, or the block a transaction was mined in
	if (newBlock(chain)) return;
	if (Date.now() - (pushedAt.get(chain) ?? -Infinity) < blockTimeOf(chain)) return;
	askHeadNow(chain).then(
		() => void newBlock(chain),
		() => blindBeat()
	);
}

/**
 * Call `tick` once a block while the page is visible, on the beat everything
 * read once a block shares: as each new head is pushed, or as one is found
 * asking while none is. A beat missed while the tab was hidden comes as it
 * shows again. Returns the stop.
 */
export function everyBlock(tick: () => void): () => void {
	const entry = () => tick();
	ticks.add(entry);
	if (!stopTimer) startTimer();
	return () => {
		if (!ticks.delete(entry) || ticks.size > 0) return;
		stopTimer?.();
		stopTimer = undefined;
	};
}

/**
 * The head of a chain is `head` (the chain's id, and the block's number and
 * hash), as something that follows that chain says (a subscription to new
 * heads). Every call of it from now on is made at it, and a new block is the
 * beat: one later than any learnt before, or another block at a number
 * already learnt (the chain reorganised). Everything read once a block is
 * read now, while the page is visible. A head of another chain than the app
 * reads (its subscription not closed yet) is kept for a turn to that chain,
 * and beats nothing. The node the reads go to has to hold the block within a
 * second or so (`BLOCK_WAITS`, chain.ts), so the heads are its own, or its
 * provider's: one further behind is better asked for its head by the timer.
 */
export function chainHeadSeen(head: Block & { readonly chainId: number }): void {
	const { chainId: chain, number, hash } = head;
	headPushed(chain, { number, hash });
	pushedAt.set(chain, Date.now());
	// Nothing reads in a hidden tab: the calls made next are made at this
	// head all the same, and it is beaten as the tab shows again
	if (document.hidden || chain !== chainId()) return;
	newBlock(chain);
}

/** Forgets the blocks beaten: a test's chain starts over (`emptyCache`) */
export function forgetBeats(): void {
	beaten.clear();
	pushedAt.clear();
}
