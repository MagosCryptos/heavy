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
//
// A block is its number and its hash: the number orders it, the hash says
// which block of that number it is. A call names the hash (chain.ts), so one
// made after the chain was reorganised at that number fails, where naming the
// number it would be answered from the other branch. Another block learnt at
// a number already learnt (a head pushed or asked for, a transaction's) is
// the chain reorganised: nothing is read at the block before it from then
// on, also when its number is below the one before.
//
// The highest block read at is the floor, and one function moves it
// (`learn`), which every block learnt goes through and which settles the pin
// in the same step: a pin that is known is known at the floor.

import type { Hex } from 'viem';
import { config } from './config.js';
import { inThisTurn, thisTurn } from './turn.js';

/** A block of a chain: its number, and the hash that says which block of that number */
export interface Block {
	readonly number: bigint;
	readonly hash: Hex;
}

/** The chain the app reads, told once (`configure({ chain })`) */
export interface Web3ChainSettings {
	/**
	 * The id of the chain a call that names none is sent to. Tracked as a
	 * $derived is: a value is kept under it, so one that reads state (an app
	 * of several chains) turns every value shown to the chain it returns
	 */
	id: () => number;
	/**
	 * Whether Multicall3's `getBlockNumber()` on `chainId` says the chain's own
	 * block number, as it does on Ethereum and most chains. The layer has it
	 * confirm the block a request of calls was answered at (chain.ts), so a
	 * node that ignores the block a call names is not believed. False for a
	 * chain where it says another's (Arbitrum's says Ethereum's, asked
	 * 2026-12-02): nothing is confirmed there. Left out, every chain's does
	 */
	confirmsBlock?: (chainId: number) => boolean;
}

// The chain the app read when it was last asked for, and how many times it
// was another than the time before
let lastChain: number | null = null;
let changes = 0;

/** The chain the reads are on now */
export function chainId(): number {
	const chain = config.chain.id();
	if (chain !== lastChain) {
		lastChain = chain;
		changes++;
	}
	return chain;
}

/**
 * How many times the app has changed the chain it reads: what a read notes as
 * it begins. A higher count as it ends says that another chain was read
 * meanwhile, also once the app is back on the first, when the id says nothing
 * of it. No call goes to another chain uncounted, since each asks which it is
 * (`chainId`)
 */
export function chainChanges(): number {
	chainId();
	return changes;
}

/** The block the calls made since the chain last moved are made at */
export interface Pin {
	/** Its own number, part of the key of every call made at it: a call made at another pin is another call */
	readonly serial: number;
	/** The block: once the head has been asked, for one that was */
	readonly block: Promise<Block>;
	/** The block once it is known, for whoever can't wait */
	known: Block | null;
}

// A pin with what decides whether the next call is made at it too: when it
// was learnt, the turn it was asked for or learnt in (turn.ts), and whether
// the head was pushed, which a call made in order to act does not ask again
interface Held extends Pin {
	at: number;
	turn: number;
	pushed: boolean;
}

// Each chain's pin, the highest block it was ever pinned to (the floor), the
// hash of each block learnt lately, by number, and how its head is asked for
// (as the last call made of it asked: through the config it was read through)
const pins = new Map<number, Held>();
const floors = new Map<number, Block>();
const learnt = new Map<number, Map<bigint, Hex>>();
const askers = new Map<number, () => Promise<Block>>();
// The highest block known to hold a transaction whose reads have followed it, by chain (`minedFloor`)
const mined = new Map<number, Block>();
// How many blocks of a chain are remembered: a reorganisation deeper than
// this below the floor reads as a node that lags
const REMEMBERED = 64;
let serials = 0;

// Where a block just learnt stands to the floor: `ahead` of it, the `floor`
// itself, `behind` it (a node that lags), or `replaced`: another block at a
// number already learnt, so the chain was reorganised there
type Placed = 'ahead' | 'floor' | 'behind' | 'replaced';

function place(chain: number, block: Block): Placed {
	let blocks = learnt.get(chain);
	if (!blocks) learnt.set(chain, (blocks = new Map()));
	const before = blocks.get(block.number);
	const floor = floors.get(chain);
	const replaced =
		floor !== undefined &&
		block.number <= floor.number &&
		(block.number === floor.number ? block.hash !== floor.hash : before !== undefined) &&
		before !== block.hash;
	blocks.set(block.number, block.hash);
	if (blocks.size > REMEMBERED) blocks.delete(blocks.keys().next().value!);
	if (!floor || block.number > floor.number) return 'ahead';
	if (replaced) return 'replaced';
	return block.number === floor.number ? 'floor' : 'behind';
}

// What a block was learnt from: the pin whose head it is the answer to, a
// head pushed, or a transaction of the app's mined in it
type Source = Held | 'pushed' | 'mined';

/**
 * A block of `chain` was learnt. This is the only code that moves the floor,
 * and it settles the pin in the same step, so the two can't disagree: a pin
 * that is known is known at the floor.
 *
 * - Ahead of the floor, or another block at a number already learnt (the
 *   chain reorganised): it is the floor from now on. Pushed or mined, it is
 *   the pin as well. The answer to a head asked for is the block of the pin
 *   that asked and of no other: a pin known at what was the floor is
 *   dropped, and the next call asks for the head. (That pin was learnt after
 *   this head was asked for, so the answer is no head for the calls made
 *   now; and it is known below the floor, or where the chain was reorganised.)
 * - The floor itself: pushed, it is the head still, so the pin known is the
 *   head as of now, and with none known one is made. Otherwise nothing moves.
 * - Behind the floor (a node that lags): nothing moves.
 *
 * The pin that asked is known at the floor either way: at its head, or at
 * the block its head does not pass.
 */
function learn(chain: number, block: Block, from: Source): Placed {
	const placed = place(chain, block);
	const moved = placed === 'ahead' || placed === 'replaced';
	if (moved) floors.set(chain, block);
	if (from === 'mined') landedBy(chain, block);
	const held = pins.get(chain);
	if (typeof from === 'object') {
		// The pin that asked is not known yet, so one that is, is another
		if (moved && held?.known) pins.delete(chain);
		from.known = floors.get(chain)!;
		from.turn = thisTurn();
	} else if (from === 'pushed' && placed === 'floor' && held?.known) {
		held.at = Date.now();
		held.pushed = true;
	} else if (moved || (from === 'pushed' && placed === 'floor')) {
		pins.set(chain, {
			serial: ++serials,
			block: Promise.resolve(block),
			known: block,
			at: Date.now(),
			turn: thisTurn(),
			pushed: from === 'pushed'
		});
	}
	return placed;
}

// What a read asked the chain as it began (`noteAsked`); null while none begins
let noting: { pin: Pin | null } | null = null;

/**
 * The pin a call of `chain` that names no block is made at: the one held,
 * while it is the head as far as the layer knows (learnt within the block
 * time, and nothing has asked for the chain anew since), or a new one, whose
 * block `askHead` is asked for. Never a block before one already pinned: a
 * head reported lower (a node that lags) leaves the pin where it was, unless
 * it is another block at a number already learnt (the chain reorganised). A
 * head that can't be asked fails every call that waits on it, and the next
 * call asks again.
 */
export function pinFor(chain: number, askHead: () => Promise<Block>): Pin {
	askers.set(chain, askHead);
	let pin = pins.get(chain);
	if (!pin || Date.now() - pin.at >= config.blockTimeMs) {
		const asked: Held = {
			serial: ++serials,
			block: (async () => askHead())().then((head) => {
				learn(chain, head, asked);
				return asked.known!;
			}),
			known: null,
			at: Date.now(),
			turn: thisTurn(),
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
 * the head is pushed, which is the head for as long as nothing newer is, or
 * the pin was asked for or learnt in this turn (turn.ts), which is the head
 * as it is now: asked anew twice in one turn, the head is asked once, and
 * the calls of the turn are made at one block. So the reads that follow a
 * transaction of the app's are made at the block it was mined in.
 */
export function askHeadAnew(): void {
	for (const [chain, pin] of pins) if (!pin.pushed && !inThisTurn(pin.turn)) pins.delete(chain);
}

/**
 * The head of `chain` asked for now, as the last call made of it asked for
 * it, which every call is made at from then on (one asked already and not
 * answered yet is waited for): what the block clock asks where no head is
 * pushed. Null while no call of the chain has been made, with nothing to ask
 * through.
 */
export function askHeadNow(chain: number): Promise<Block> | null {
	const askHead = askers.get(chain);
	if (!askHead) return null;
	if (pins.get(chain)?.known) pins.delete(chain);
	return pinFor(chain, askHead).block;
}

/**
 * The head of `chain` is `head`, as it was pushed: the calls from now on are
 * made at it, and none asks for the head while one is pushed each block.
 */
export function headPushed(chain: number, head: Block): void {
	learn(chain, head, 'pushed');
}

/**
 * The newest block learnt of `chain`: the floor. It moves to a block later
 * than any learnt before, or to another block where the chain was
 * reorganised, never for a node that lags; null with none, or once the one
 * it was at left the chain (`blockLeft`).
 */
export function floorOf(chain: number): Block | null {
	return floors.get(chain) ?? null;
}

/** A transaction of the app's was mined in `block` of `chain`: what is read of it from now on is read at that block, or a later one */
export function minedAt(chain: number, block: Block): void {
	learn(chain, block, 'mined');
}

/**
 * Transactions nobody saw mined (sent from elsewhere, or before a reload) are
 * part of `chain` at `block`: a count of the account's made there says so.
 * They landed in it or before it, so what is read from now on must not be
 * from before it. The calls are made at it already, or at a later one: a
 * count is made where they are.
 */
export function landedBy(chain: number, block: Block): void {
	// The highest so far. With none, any block above the chain's first is:
	// that one, as a floor, would hold nothing back
	if (block.number > (mined.get(chain)?.number ?? 0n)) mined.set(chain, block);
}

/**
 * The highest block a transaction of the app's was mined in on `chain`, or
 * that ones it did not see mined were found to have landed by (`landedBy`);
 * null with neither. What is read after it, from whatever source, must not be
 * from before it. A call is made at it or a later block (the floor); a
 * source that is no node of the chain (an indexer) is told of it
 * (`sharedRequest`), and nothing is sent before the read node has reached it
 * (mining.ts).
 */
export function minedFloor(chain: number): Block | null {
	return mined.get(chain) ?? null;
}

/**
 * A node said `block` is no longer part of `chain`: it was reorganised away.
 * Nothing more is read at it, and nothing holds the next head asked for
 * above it.
 */
export function blockLeft(chain: number, block: Block): void {
	if (floors.get(chain)?.hash !== block.hash) return;
	floors.delete(chain);
	// A pin that is known is known at the floor: at this block
	if (pins.get(chain)?.known) pins.delete(chain);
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

/** Whether a read is beginning (`noteAsked`): what is called now is part of what it asks */
export function readBeginning(): boolean {
	return noting !== null;
}

/** Forgets every pin and every block ever pinned to: a test's chain starts over */
export function forgetPosition(): void {
	pins.clear();
	floors.clear();
	learnt.clear();
	mined.clear();
	askers.clear();
}
