// One beat for everything read again once a block. Each value ran a timer of
// its own, a block apart but at its own moment, so their reads went out one
// by one; on one beat they go out together, at one block (position.ts).
//
// A beat is a block: one for each block the layer learns of the chain the app
// reads, however it learns it, and never a second for a block already beaten.
// Where heads are pushed (`chainHeadSeen`, which a subscription to new heads
// calls) each is learnt as it lands, and no head is asked for. With none
// pushed for a block's time (no socket, or one late or gone quiet) the timer
// asks for the head, and beats if it is a new one. Two clocks, the socket and
// a timer, once each beat on their own, and a block a moment late was read
// twice. When the head can't be asked (the RPC down) the timer beats all the
// same: what failed is tried again on the beat, and what checks the RPC
// checks it.

import { blockPassed, chainMoved } from './calls.js';
import { config } from './config.js';
import { contain } from './contain.js';
import { poll } from './poll.js';
import { askHeadNow, chainId, floorOf, headPushed, type Block } from './position.js';

const ticks = new Set<() => void>();
let stopTimer: (() => void) | undefined;
// When a head was last pushed, in ms
let pushedAt = -Infinity;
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
	// Learnt while nothing beat for it: pushed while the tab was hidden,
	// asked for by a read, or the block a transaction was mined in
	if (newBlock(chain)) return;
	if (Date.now() - pushedAt < config.blockTimeMs) return;
	const asked = askHeadNow(chain);
	if (!asked) return blindBeat();
	asked.then(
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
	stopTimer ??= poll(onTimer, config.blockTimeMs);
	return () => {
		if (!ticks.delete(entry) || ticks.size > 0) return;
		stopTimer?.();
		stopTimer = undefined;
	};
}

/**
 * The head of the chain the app reads is `head` (its number and its hash),
 * as something that follows the chain says (a subscription to new heads).
 * Every call from now on is made at it, and a new block is the beat: one
 * later than any learnt before, or another block at a number already learnt
 * (the chain reorganised). Everything read once a block is read now, while
 * the page is visible.
 */
export function chainHeadSeen(head: Block): void {
	headPushed(head);
	pushedAt = Date.now();
	// Nothing reads in a hidden tab: the calls made next are made at this
	// head all the same, and it is beaten as the tab shows again
	if (document.hidden) return;
	newBlock(chainId());
}

/** Forgets the blocks beaten: a test's chain starts over (`emptyCache`) */
export function forgetBeats(): void {
	beaten.clear();
	pushedAt = -Infinity;
}
