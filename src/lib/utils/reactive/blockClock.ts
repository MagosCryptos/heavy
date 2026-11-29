// SPIKE: one beat for everything read again once a block. Each value used
// to run a timer of its own, a block apart but at its own moment, so their
// reads went out one by one; on one beat they go out together, which viem
// batches into fewer multicalls. Once something reads the chain's block
// number for it (`driveBlockClock`), a beat that finds no new block reads
// nothing.

import { poll } from './poll.js';
import { BLOCK_TIME_MS } from '../timing.js';

type Tick = () => void;

const ticks = new Set<Tick>();
let stopBeat: (() => void) | undefined;
let readBlock: (() => Promise<bigint>) | null = null;
let lastBlock: bigint | null = null;

async function beat() {
	if (readBlock) {
		let block: bigint | undefined;
		try {
			block = await readBlock();
		} catch {
			// The block number could not be read: the reads go out anyway, and
			// their failures say what the RPC's state is
		}
		if (block !== undefined) {
			if (lastBlock !== null && block <= lastBlock) return;
			lastBlock = block;
		}
	}
	for (const tick of [...ticks]) tick();
}

/**
 * Call `tick` on each new block, while the page is visible: on each beat
 * (`BLOCK_TIME_MS`) that finds one, or on each beat until something reads the
 * block number. A beat missed while the tab was hidden comes as it shows
 * again. Returns the stop.
 */
export function everyBlock(tick: Tick): () => void {
	const entry: Tick = () => tick();
	ticks.add(entry);
	stopBeat ??= poll(() => void beat(), BLOCK_TIME_MS);
	return () => {
		if (!ticks.delete(entry) || ticks.size > 0) return;
		stopBeat?.();
		stopBeat = undefined;
	};
}

/** Read the chain's block number on each beat, so a beat with no new block reads nothing. Returns the undo */
export function driveBlockClock(read: () => Promise<bigint>): () => void {
	readBlock = read;
	return () => {
		if (readBlock === read) readBlock = null;
		lastBlock = null;
	};
}
