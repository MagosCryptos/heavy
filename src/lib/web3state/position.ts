// Where the reads are: the chain the app reads, and the block each call of
// it is made at.
//
// The chain the app tells the layer once (`configure({ chain })`; Ethereum's
// until it does). It is part of every key, a call's and a value's, so what
// was read on one chain is never the answer on another: an app that turns to
// another chain finds every value as one never read, and the one it left as
// it was on a turn back.
//
// The block is the chain's head as the layer last learnt it (the pin): asked
// of the RPC once, by the first call made since the chain moved (calls.ts),
// or pushed (`chainHeadSeen`, blockClock.ts), or the block a transaction of the app's was
// mined in. Every call that names no block of its own names the pin, so
// - what is read together is read of one state of the chain, whichever node
//   answers each call;
// - nothing is read at a block before one already read at: a node that
//   lags is asked for the block it lacks, and fails, where it would have
//   answered with the state before;
// - what is read after a transaction of the app's is read at the block it
//   was mined in, or a later one.
// Asked for `latest`, each node answered with its own head, and nothing said
// which.

import { config } from './config.js';

/** The chain the app reads, told once (`configure({ chain })`) */
export interface Web3ChainSettings {
	/**
	 * The id of the chain a call that names none is sent to. Tracked as a
	 * $derived is: a value is kept under it, so one that reads state (an app
	 * of several chains) turns every value shown to the chain it returns
	 */
	id: () => number;
}

/** The chain the reads are on now */
export function chainId(): number {
	return config.chain.id();
}

/** The block the calls made since the chain last moved are made at */
export interface Pin {
	/** Its own number, part of the key of every call made at it: a call made at another pin is another call */
	readonly serial: number;
	/** The block's number: once the head has been asked, for one that was */
	readonly block: Promise<bigint>;
	/** The block's number once it is known, for whoever can't wait */
	number: bigint | null;
}

// A pin with what decides whether the next call is made at it too: when it
// was learnt, and whether the head was pushed, which a call made in order to
// act does not ask again
interface Held extends Pin {
	at: number;
	pushed: boolean;
}

// Each chain's pin, the highest block it was ever pinned to, and the latest
// head pushed
const pins = new Map<number, Held>();
const floors = new Map<number, bigint>();
const pushed = new Map<number, bigint>();
let serials = 0;

function known(chain: number, block: bigint, pushed: boolean): Held {
	floors.set(chain, block);
	const pin = {
		serial: ++serials,
		block: Promise.resolve(block),
		number: block,
		at: Date.now(),
		pushed
	};
	pins.set(chain, pin);
	return pin;
}

// What a read asked the chain as it began (`noteAsked`); null while none begins
let noting: { pin: Pin | null } | null = null;

/**
 * The pin a call of `chain` that names no block is made at: the one held,
 * while it is the head as far as the layer knows (learnt within the block
 * time, and nothing has asked for the chain anew since), or a new one, whose
 * block `askHead` is asked for. Never a block before one already pinned: a
 * head reported lower (a node that lags) leaves the pin where it was. A head
 * that can't be asked fails every call that waits on it, and the next call
 * asks again.
 */
export function pinFor(chain: number, askHead: () => Promise<bigint>): Pin {
	let pin = pins.get(chain);
	if (!pin || Date.now() - pin.at >= config.blockTimeMs) {
		const asked: Held = {
			serial: ++serials,
			block: (async () => askHead())().then((head) => {
				const floor = floors.get(chain) ?? 0n;
				const block = head > floor ? head : floor;
				floors.set(chain, block);
				asked.number = block;
				return block;
			}),
			number: null,
			at: Date.now(),
			pushed: false
		};
		asked.block.catch(() => {
			if (pins.get(chain) === asked) pins.delete(chain);
		});
		pins.set(chain, asked);
		pin = asked;
	}
	if (noting && !noting.pin && chain === chainId()) noting.pin = pin;
	return pin;
}

/**
 * The chain is asked for anew: the next call asks for its head again, unless
 * the head is pushed, which is the head for as long as nothing newer is.
 */
export function askHeadAnew(): void {
	for (const [chain, pin] of pins) if (!pin.pushed) pins.delete(chain);
}

/**
 * The head of the chain the app reads is `blockNumber`, as it was pushed:
 * the calls from now on are made at it, and none asks for the head while
 * one is pushed each block. Returns whether it is a head later than any
 * pushed before.
 */
export function headPushed(blockNumber: bigint): boolean {
	const chain = chainId();
	const later = blockNumber > (pushed.get(chain) ?? 0n);
	if (later) pushed.set(chain, blockNumber);
	const floor = floors.get(chain) ?? 0n;
	// A head before a block already read at is no head to read at
	if (blockNumber < floor) return later;
	const held = pins.get(chain);
	if (blockNumber === floor && held?.number === floor) {
		// The block it is pinned to already (a transaction of the app's was
		// mined in it): the head still, as of now
		held.at = Date.now();
		held.pushed = true;
	} else {
		known(chain, blockNumber, true);
	}
	return later;
}

/** A transaction of the app's was mined in `blockNumber`: what is read from now on is read at it, or a later block */
export function minedAt(blockNumber: bigint): void {
	const chain = chainId();
	if (blockNumber > (floors.get(chain) ?? 0n)) known(chain, blockNumber, false);
}

/**
 * Runs `start`, which begins a read, and returns what it returned with the
 * pin of the first call the read made of the chain the app reads, before it
 * first waited for anything: null when it began with none (a request to the
 * subgraph or an API, a call that names its own block). A read's later calls
 * can't be told from anyone else's, and are made at that pin or a later one.
 */
export function noteAsked<T>(start: () => T): { started: T; pin: Pin | null } {
	const outer = noting;
	const asked: { pin: Pin | null } = (noting = { pin: null });
	try {
		return { started: start(), pin: asked.pin };
	} finally {
		noting = outer;
		// A read begun inside another's beginning is part of what that one asks
		if (outer && !outer.pin) outer.pin = asked.pin;
	}
}

/** Forgets every pin and every block ever pinned to: a test's chain starts over */
export function forgetPosition(): void {
	pins.clear();
	floors.clear();
	pushed.clear();
}
