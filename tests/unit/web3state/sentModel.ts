// What becomes of a transaction once the wallet answered with its hash
// (web3Transaction.svelte.ts, mining.ts), said once, as plain data and one
// function: the facts it depends on, and what whoever looks at the
// transaction finds once the chain has done what the facts say (`expected`).
// `sentTable.test.ts` builds every combination of the facts, walks the real
// Web3Transaction through each, with the real viem and wagmi over a scripted
// node, and fails where the two disagree; `sentTable.md` is the same, printed.

/** What takes the transaction's nonce: itself, mined; another transaction of the account's; or nothing while the test looks */
export type Fate = 'succeeds' | 'reverts' | 'repriced' | 'cancelled' | 'replaced' | 'nothing';

/** What the node the transaction was sent through answers when asked for it (`lookUpSent`); 'not asked' with no such option */
export type Lookup =
	'not asked' | 'the transaction' | 'nothing' | 'another transaction' | 'a failure';

/** What whoever holds the transaction does while it is on its way */
export type Meanwhile =
	| 'nothing'
	| 'stops it and runs it again while it waits'
	| 'stops it, and runs it again once the chain has moved'
	| 'stops it before the wallet answers'
	| 'sees its wait fail, and runs it again once the chain has moved';

export interface Facts {
	/** The read node holds the transaction while it waits to be mined */
	heard: boolean;
	lookup: Lookup;
	fate: Fate;
	/** Whether the fate was mined before the wait for the transaction began, or after; null with no fate */
	mined: 'before' | 'after' | null;
	/** The read node answers `eth_getTransactionBySenderAndNonce` */
	nonceSlot: boolean;
	meanwhile: Meanwhile;
}

/** Which transaction a hash is */
export type Named = 'the original' | 'its replacement' | 'a second one';

export interface Outcome {
	status: 'idle' | 'pending' | 'confirming' | 'success' | 'error';
	hash: Named | null;
	unmined: boolean;
	error: string | null;
	/** How many times the wallet was asked to send */
	sends: number;
	/** The receipts the reads followed, in turn, and how many of those rounds named what the transaction changes */
	followed: Named[];
	named: number;
	/** The receipts `onMined` was told of */
	told: Named[];
}

export const LOOKUPS: readonly Lookup[] = [
	'not asked',
	'the transaction',
	'nothing',
	'another transaction',
	'a failure'
];
export const FATES: readonly Fate[] = [
	'succeeds',
	'reverts',
	'repriced',
	'cancelled',
	'replaced',
	'nothing'
];
export const MEANWHILE: readonly Meanwhile[] = [
	'nothing',
	'stops it and runs it again while it waits',
	'stops it, and runs it again once the chain has moved',
	'stops it before the wallet answers',
	'sees its wait fail, and runs it again once the chain has moved'
];

/** Every combination of the facts */
export function everyFacts(): Facts[] {
	const all: Facts[] = [];
	for (const meanwhile of MEANWHILE)
		for (const fate of FATES)
			for (const mined of fate === 'nothing' ? [null] : (['before', 'after'] as const))
				for (const heard of [true, false])
					for (const nonceSlot of [true, false])
						for (const lookup of LOOKUPS)
							all.push({ heard, lookup, fate, mined, nonceSlot, meanwhile });
	return all;
}

const REVERTED = 'Transaction reverted on-chain';
const CANCELLED = 'Transaction was cancelled from your wallet.';
const REPLACED = 'Transaction was replaced by a different one from your wallet.';

/** The transaction is mined itself */
const own = (fate: Fate) => fate === 'succeeds' || fate === 'reverts';
/** Another transaction of the account's took its nonce */
export const taken = (fate: Fate) =>
	fate === 'repriced' || fate === 'cancelled' || fate === 'replaced';

/** The layer was handed the transaction's own sender and nonce */
export const recorded = (facts: Facts) => facts.lookup === 'the transaction';

/**
 * Whether a wait finds what became of the transaction. Its own receipt is
 * found by its hash, whenever it began. What took its nonce is found in the
 * blocks from the one the wait began at, by a wait that knows the sender and
 * nonce (the read node returned the transaction, or the record says them);
 * and in a block before, only in the nonce slot: by the record, on a node
 * that answers for the slot.
 */
function finds(facts: Facts, beganBefore: boolean): boolean {
	if (own(facts.fate)) return true;
	if (!taken(facts.fate)) return false;
	return beganBefore ? facts.heard || recorded(facts) : recorded(facts) && facts.nonceSlot;
}

const waiting = (): Outcome => ({
	status: 'confirming',
	hash: 'the original',
	unmined: false,
	error: null,
	sends: 1,
	followed: [],
	named: 0,
	told: []
});

// The receipt that is found is of a successful transaction, unless the
// transaction itself reverted: a repricing, a cancellation and another
// transaction all succeed
const receiptSucceeded = (fate: Fate) => fate !== 'reverts';

// The rule: the reads follow each mined transaction of its own once,
// whichever comes upon it, and for what it changes when it succeeded
function follows(before: Outcome, receipt: Named, succeeded: boolean): Outcome {
	if (before.followed.includes(receipt)) return before;
	return {
		...before,
		followed: [...before.followed, receipt],
		named: before.named + (succeeded ? 1 : 0)
	};
}

// `onMined` is told of each receipt once, by a run that comes upon it
const tells = (told: Named[], receipt: Named): Named[] =>
	told.includes(receipt) ? told : [...told, receipt];

/** The receipt the fate leaves in its nonce */
const receiptOf = (fate: Fate): Named => (own(fate) ? 'the original' : 'its replacement');

/** What a run that follows the wait to its end makes of the fate it finds */
function followed(before: Outcome, fate: Fate): Outcome {
	const after: Outcome = {
		...follows(before, receiptOf(fate), receiptSucceeded(fate)),
		told: tells(before.told, receiptOf(fate))
	};
	switch (fate) {
		case 'succeeds':
			return { ...after, status: 'success' };
		case 'reverts':
			return { ...after, status: 'error', error: REVERTED };
		case 'repriced':
			return { ...after, status: 'success', hash: 'its replacement' };
		case 'cancelled':
			return { ...after, status: 'error', hash: null, error: CANCELLED };
		case 'replaced':
			return { ...after, status: 'error', hash: null, error: REPLACED };
		case 'nothing':
			return before;
	}
}

/** The reads that follow a transaction mined while no run followed it: no more is said of it */
function minedUnfollowed(before: Outcome, fate: Fate): Outcome {
	return {
		...follows(before, receiptOf(fate), receiptSucceeded(fate)),
		// What it can still do is kept for the next run: the repriced one is
		// waited for, and what a cancellation or another transaction replaced
		// is sent anew
		hash: fate === 'repriced' ? 'its replacement' : taken(fate) ? null : before.hash
	};
}

// A second transaction, sent because the first can no longer do the work,
// is mined and succeeds
function sentAnew(before: Outcome): Outcome {
	return {
		...follows(before, 'a second one', true),
		status: 'success',
		hash: 'a second one',
		error: null,
		sends: before.sends + 1,
		told: tells(before.told, 'a second one')
	};
}

/**
 * A run again of a transaction whose fate is known to the chain, from where
 * `before` left it: the receipt it finds mined is told of, and followed, as
 * the rules say, once each
 */
function runAgain(before: Outcome, fate: Fate): Outcome {
	// Nothing behind it any more: it is sent anew
	if (before.hash === null) return sentAnew(before);
	const mined: Named = before.hash;
	const found: Outcome = {
		...follows(before, mined, receiptSucceeded(fate)),
		told: tells(before.told, mined)
	};
	// Its receipt says it reverted: it can never do the work
	if (fate === 'reverts') return sentAnew(found);
	return { ...found, status: 'success', error: null };
}

/** What whoever looks at the transaction finds, once the chain has done what `facts` say and time has passed */
export function expected(facts: Facts): Outcome {
	const { fate, meanwhile } = facts;
	const beganBefore = facts.mined === 'after';
	const found = finds(facts, beganBefore);
	// Found as the wait begins, so before anything is done meanwhile
	const atOnce = facts.mined === 'before' && found;

	if (meanwhile === 'nothing') return found ? followed(waiting(), fate) : waiting();

	if (meanwhile === 'stops it before the wallet answers')
		return found ? minedUnfollowed(waiting(), fate) : waiting();

	if (atOnce) return runAgain(followed(waiting(), fate), fate);

	// Nothing was found when the wait failed, and the run again asks the
	// chain: a transaction of its own mined is found by its hash, and what took
	// its nonce by a new wait, begun after it was mined
	if (meanwhile === 'sees its wait fail, and runs it again once the chain has moved') {
		if (own(fate)) return runAgain(waiting(), fate);
		return finds(facts, false) ? followed(waiting(), fate) : waiting();
	}

	if (!found) return waiting();

	// One wait, whichever run waits for it: the reads follow once, and the
	// run still followed says what became of it
	if (meanwhile === 'stops it and runs it again while it waits') return followed(waiting(), fate);

	// Mined while nothing followed it, then run again
	return runAgain(minedUnfollowed(waiting(), fate), fate);
}

/** Whether the reads followed each receipt once, every one `onMined` was told of among them */
export const followsOnce = (outcome: Outcome): boolean =>
	new Set(outcome.followed).size === outcome.followed.length &&
	outcome.told.every((receipt) => outcome.followed.includes(receipt));

/** Whether `outcome` is a transaction still waited for, of which nothing was learnt */
export const stillWaits = (outcome: Outcome): boolean =>
	outcome.status === 'confirming' && outcome.hash === 'the original' && outcome.told.length === 0;

/** The outcome in a line, for the printed table and a failing cell */
export function says(outcome: Outcome): string {
	return [
		outcome.status,
		`hash: ${outcome.hash ?? 'none'}`,
		...(outcome.unmined ? ['may still be mined'] : []),
		...(outcome.error ? [`"${outcome.error}"`] : []),
		`sent ${outcome.sends === 1 ? 'once' : `${outcome.sends} times`}`,
		`reads followed ${outcome.followed.join(', then ') || 'nothing'}${outcome.followed.length === 0 ? '' : ` (${outcome.named} for what it changes)`}`,
		`told of ${outcome.told.join(', then ') || 'no receipt'}`
	].join('; ');
}

/** The facts in a line */
export function describes(facts: Facts): string {
	return [
		facts.fate === 'nothing'
			? 'nothing takes its nonce'
			: `${facts.fate} ${facts.mined} the wait began`,
		facts.heard ? 'the read node holds it' : 'the read node never heard of it',
		facts.nonceSlot ? 'the node answers for a nonce slot' : 'the node has no nonce-slot method',
		`asked where it was sent: ${facts.lookup}`,
		`meanwhile: ${facts.meanwhile}`
	].join('; ');
}
