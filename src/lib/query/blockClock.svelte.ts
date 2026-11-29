// One beat for everything read again once a block. Each value ran a timer of
// its own, a block apart but at its own moment, so their reads went out one
// by one; on one beat they go out together, and viem batches them into fewer
// multicalls.

import { poll } from '#lib/utils/poll.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

const ticks = new Set<() => void>();
let stopBeat: (() => void) | undefined;

/**
 * Call `tick` once a block (`BLOCK_TIME_MS`) while the page is visible, on the
 * beat everything read once a block shares. A beat missed while the tab was
 * hidden comes as it shows again. Returns the stop.
 */
export function everyBlock(tick: () => void): () => void {
	const entry = () => tick();
	ticks.add(entry);
	stopBeat ??= poll(() => {
		for (const each of [...ticks]) each();
	}, BLOCK_TIME_MS);
	return () => {
		if (!ticks.delete(entry) || ticks.size > 0) return;
		stopBeat?.();
		stopBeat = undefined;
	};
}

/**
 * Read these again once a block while the component that calls this lives:
 * call it while the component initialises, as a query for its inputs is made
 */
export function refreshEveryBlock(...queries: readonly { refresh(): unknown }[]): void {
	$effect(() =>
		everyBlock(() => {
			for (const query of queries) void query.refresh();
		})
	);
}
