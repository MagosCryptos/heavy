// One beat for everything read again once a block. Each value ran a timer of
// its own, a block apart but at its own moment, so their reads went out one
// by one; on one beat they go out together, and viem batches them into fewer
// multicalls.

import { chainMoved } from './calls.js';
import { config } from './config.js';
import { poll } from './poll.js';

const ticks = new Set<() => void>();
let stopBeat: (() => void) | undefined;

/**
 * Call `tick` once a block (`config.blockTimeMs`) while the page is visible, on the
 * beat everything read once a block shares. A beat missed while the tab was
 * hidden comes as it shows again. Returns the stop.
 */
export function everyBlock(tick: () => void): () => void {
	const entry = () => tick();
	ticks.add(entry);
	stopBeat ??= poll(() => {
		// A block has passed: what each tick reads is asked of the chain anew
		chainMoved();
		for (const each of [...ticks]) each();
	}, config.blockTimeMs);
	return () => {
		if (!ticks.delete(entry) || ticks.size > 0) return;
		stopBeat?.();
		stopBeat = undefined;
	};
}
