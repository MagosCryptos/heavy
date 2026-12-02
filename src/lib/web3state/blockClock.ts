// One beat for everything read again once a block. Each value ran a timer of
// its own, a block apart but at its own moment, so their reads went out one
// by one; on one beat they go out together, at one block (position.ts).
//
// The beat is the chain's own where its heads are pushed (`chainHeadSeen`,
// which a subscription to new heads calls): everything is read as a block
// lands, at that block, and no head is asked for. With none pushed for a
// block's time (no socket, or one that went quiet) it is a timer at the
// block time, and the first call of each beat asks for the head.

import { chainMoved } from './calls.js';
import { config } from './config.js';
import { poll } from './poll.js';
import { headPushed, type Block } from './position.js';

const ticks = new Set<() => void>();
let stopBeat: (() => void) | undefined;
// When a pushed head last beat, in ms
let pushedBeatAt = -Infinity;

function beat() {
	// A block has passed: what each tick reads is asked of the chain anew
	chainMoved();
	for (const each of [...ticks]) each();
}

/**
 * Call `tick` once a block while the page is visible, on the beat everything
 * read once a block shares: as each head is pushed, or every
 * `config.blockTimeMs` while none is. A beat missed while the tab was hidden
 * comes as it shows again. Returns the stop.
 */
export function everyBlock(tick: () => void): () => void {
	const entry = () => tick();
	ticks.add(entry);
	stopBeat ??= poll(() => {
		// A head pushed within the block time was this block's beat
		if (Date.now() - pushedBeatAt >= config.blockTimeMs) beat();
	}, config.blockTimeMs);
	return () => {
		if (!ticks.delete(entry) || ticks.size > 0) return;
		stopBeat?.();
		stopBeat = undefined;
	};
}

/**
 * The head of the chain the app reads is `head` (its number and its hash),
 * as something that follows the chain says (a subscription to new heads).
 * Every call from now on is made at it, and a new head is the beat: one
 * later than any pushed before, or another block at a number already seen
 * (the chain reorganised). Everything read once a block is read now, while
 * the page is visible.
 */
export function chainHeadSeen(head: Block): void {
	if (!headPushed(head)) return;
	// Nothing reads in a hidden tab: the calls made next are made at this
	// head all the same
	if (document.hidden) return;
	pushedBeatAt = Date.now();
	beat();
}
