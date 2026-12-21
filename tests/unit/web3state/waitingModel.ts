// What is shown of an account's transactions still to be mined, said once as
// plain data: what happened to them, what each count's node answered, and
// what follows from the answers alone. The rule is of the evidence, never of
// how the layer keeps it: a transaction waits when some answer showed it sent
// and none showed it mined, and those that waited have landed when an answer
// leaves none of them. One can also be sent and mined between two counts: an
// answer then shows the chain past all that had been shown sent, by more than
// the app's own. Either way nothing says what changed, so everything is read
// again, once, and from a block that holds all that were shown mined. A flow
// is held for as long as one waits by what the answers have shown, also when
// the count it asks for is not answered. And one whose wallet gave no answer
// asks it again only when none waits and the chain has mined no more than the
// flow knew sent.
//
// An answer shows mined what the chain holds at the block it is asked at,
// which is the last one the app heard of: one mined after that is not in what
// the app reads, and is still to come as far as it can show. A node a block
// behind may go by its own head instead, and show less. Of the app's own that
// was mined its nonce is known, which shows every one before it mined too.

/** What can happen. Every count is made by a node that has everything, unless the event says which */
export const EVENTS = [
	'one is sent elsewhere',
	'the oldest is mined',
	'the oldest is mined, in a block the app has not heard of',
	'a block passes',
	'a block passes, for a node with no mempool',
	'a block passes, with the node down',
	'one of the app’s own is mined',
	'a flow is built',
	'the flow’s ask goes unanswered',
	'the flow is retried',
	'the wallet switches'
] as const;

/** Those of them the app does itself, their count poorly answered */
export const POORLY_ANSWERED = [
	'one of the app’s own is mined, for a node a block behind',
	'a flow is built, with the node down',
	'the flow is retried, with the node down'
] as const;
export type Event = (typeof EVENTS)[number] | (typeof POORLY_ANSWERED)[number];

export type Node = 'has everything' | 'no mempool' | 'a block behind' | 'down';

export const nodeOf = (event: Event): Node =>
	event.endsWith('for a node with no mempool')
		? 'no mempool'
		: event.endsWith('for a node a block behind')
			? 'a block behind'
			: event.endsWith('with the node down')
				? 'down'
				: 'has everything';

/** The account's transactions, as the chain has them */
export interface Truth {
	/** How many it has sent */
	sent: number;
	/** How many of them are mined */
	mined: number;
	/** How many were, a block before the latest */
	minedBefore: number;
	/** How many are mined in the blocks the app has heard of */
	heard: number;
}

/**
 * The two readings of a count, as `node` answers them: how many are mined at
 * the block it is asked at, or, for one a block behind, at its own head
 * whatever block it is asked at
 */
export function answers(truth: Truth, node: Node): { pending: number; mined: number } | null {
	if (node === 'down') return null;
	return {
		pending: node === 'no mempool' ? truth.mined : truth.sent,
		mined: node === 'a block behind' ? truth.minedBefore : truth.heard
	};
}

export interface Standing {
	truth: Truth;
	/** Every count of sent and of mined transactions an answer has shown */
	shownSent: readonly number[];
	shownMined: readonly number[];
	/** The app's own, seen mined, whose nonces no count has read yet: the count mined each makes sure of */
	unread: readonly number[];
	/** The wallet is on the account, or on another, which has nothing waiting */
	connected: boolean;
	/** 'failed': its wallet was asked and gave no answer, so nothing is known sent */
	flow: 'none' | 'held' | 'on its review' | 'failed' | 'spent' | 'stopped';
	/** How many of the account's transactions had been shown sent when the flow was built, or sent anyway */
	cleared: number;
}

/** What whoever looks finds, and what the event took */
export interface Seen {
	/** What is shown of the connected account */
	count: number;
	flow: Standing['flow'];
	/** What the flow says it is held behind */
	heldBehind: number | null;
	/** How many counts were asked for, of either account */
	counts: number;
	/** How many times everything was read again, since nothing says what changed */
	rounds: number;
	/** Where it was: how many of the account's are mined at the block nothing read then may be from before */
	from: number | null;
	/** How many times the flow asked the wallet */
	asks: number;
}

type Shown = Pick<Standing, 'shownSent' | 'shownMined'>;

/** The most transactions the answers have shown mined, and sent: what is mined was sent */
export const minedShown = ({ shownMined }: Shown) => Math.max(0, ...shownMined);
export const sentShown = (shown: Shown) => Math.max(minedShown(shown), ...shown.shownSent);

/** How many wait, by what the answers have shown */
export const waits = (shown: Shown) => sentShown(shown) - minedShown(shown);

/** The chain as it stands, and nothing shown of it yet but by the first count */
export function begins(truth: Truth): Standing {
	const { pending, mined } = answers(truth, 'has everything')!;
	return {
		truth,
		shownSent: [pending],
		shownMined: [mined],
		unread: [],
		connected: true,
		flow: 'none',
		cleared: 0
	};
}

type Made = { after: Standing; counts: number; rounds: number; asks: number };

// One count of the account, with the app's own read along with it, and, when
// it shows that all that waited have landed, or that the chain is past all
// that had been shown sent by more than the app's own, everything read again:
// the count too, which is the second of that event
function counted(before: Standing, node: Node): Made {
	const answer = answers(before.truth, node);
	if (!answer) return { after: before, counts: 1, rounds: 0, asks: 0 };
	const after: Standing = {
		...before,
		shownSent: [...before.shownSent, answer.pending],
		shownMined: [...before.shownMined, answer.mined, ...before.unread],
		unread: []
	};
	const landed = waits(before) > 0 && waits(after) === 0;
	// Each of the app's own makes sure of the count mined up to itself, and
	// accounts for one of them: itself
	const own = before.unread.filter((mined) => mined > sentShown(before)).length;
	const unseen = minedShown(after) - sentShown(before) > own;
	if (!landed && !unseen) return { after, counts: 1, rounds: 0, asks: 0 };
	return {
		after: { ...after, flow: landed && after.flow === 'held' ? 'spent' : after.flow },
		counts: 2,
		rounds: 1,
		asks: 0
	};
}

// A count that failed is made again as the flow it left held comes to be
// shown, as any value is whose read has failed
const triedAgain = (node: Node, flow: Standing['flow']) =>
	node === 'down' && flow === 'held' ? 1 : 0;

/** What `event` makes of `before` */
export function step(before: Standing, event: Event): Made {
	const { truth } = before;
	const nothing = { counts: 0, rounds: 0, asks: 0 };
	switch (event) {
		case 'one is sent elsewhere':
			return { after: { ...before, truth: { ...truth, sent: truth.sent + 1 } }, ...nothing };
		case 'the oldest is mined':
		case 'the oldest is mined, in a block the app has not heard of': {
			const mined = Math.min(truth.sent, truth.mined + 1);
			const heard = event === 'the oldest is mined' ? mined : truth.heard;
			const minedBefore = truth.mined;
			return { after: { ...before, truth: { ...truth, mined, minedBefore, heard } }, ...nothing };
		}
		case 'one of the app’s own is mined':
		case 'one of the app’s own is mined, for a node a block behind': {
			// The one it sent last, so every one before it is mined too. All that is
			// shown is read again after it, of whichever account
			const all = truth.sent + 1;
			const after: Standing = {
				...before,
				truth: { sent: all, mined: all, minedBefore: truth.mined, heard: all },
				unread: [...before.unread, all]
			};
			return before.connected ? counted(after, nodeOf(event)) : { after, ...nothing, counts: 1 };
		}
		case 'a flow is built':
		case 'a flow is built, with the node down': {
			// The wallet has to be on the account for it to be sent
			if (!before.connected) return { after: before, ...nothing };
			const built = counted({ ...before, flow: 'none' }, nodeOf(event));
			const flow = waits(built.after) > 0 ? 'held' : 'on its review';
			return {
				...built,
				after: { ...built.after, flow, cleared: sentShown(built.after) },
				counts: built.counts + triedAgain(nodeOf(event), flow)
			};
		}
		case 'the flow’s ask goes unanswered':
			// On its review it is confirmed. Held, it is sent anyway, past all
			// that were shown sent, and confirmed on its review. Either way it
			// asks the wallet, which never answers: whether the wallet sent it,
			// nothing says
			if (before.flow === 'on its review')
				return { after: { ...before, flow: 'failed' }, ...nothing, asks: 1 };
			if (before.flow === 'held')
				return {
					after: { ...before, flow: 'failed', cleared: sentShown(before) },
					...nothing,
					asks: 1
				};
			return { after: before, ...nothing };
		case 'the flow is retried':
		case 'the flow is retried, with the node down': {
			// With the wallet on another account, the step is refused before any count
			if (before.flow !== 'failed' || !before.connected) return { after: before, ...nothing };
			// Counted first. Mined past what the flow knew sent: one it never
			// saw sent, which may be the step itself, so it is spent. Some
			// waiting: held behind them, as a new flow is. Else the wallet is
			// asked again, and answers no more than before
			const retried = counted(before, nodeOf(event));
			const flow =
				minedShown(retried.after) > before.cleared
					? 'spent'
					: waits(retried.after) > 0
						? 'held'
						: 'failed';
			return {
				...retried,
				after: { ...retried.after, flow },
				counts: retried.counts + triedAgain(nodeOf(event), flow),
				asks: flow === 'failed' ? 1 : 0
			};
		}
		case 'the wallet switches': {
			// What the flow was built from, or is held behind, is the account before's
			const flow =
				before.flow === 'held' || before.flow === 'on its review' ? 'stopped' : before.flow;
			const after = { ...before, connected: !before.connected, flow } as const;
			return after.connected ? counted(after, 'has everything') : { after, ...nothing, counts: 1 };
		}
		default: {
			// A block, which the app hears of: those waiting are counted again,
			// for as long as some are
			const after = {
				...before,
				truth: { ...truth, minedBefore: truth.mined, heard: truth.mined }
			};
			return before.connected && waits(before) > 0
				? counted(after, nodeOf(event))
				: { after, ...nothing };
		}
	}
}

/** What whoever looks finds of a standing */
export const found = ({ after, counts, rounds, asks }: Made): Seen => ({
	count: after.connected ? waits(after) : 0,
	flow: after.flow,
	heldBehind: after.flow === 'held' ? waits(after) : null,
	counts,
	rounds,
	from: rounds > 0 ? minedShown(after) : null,
	asks
});

/** What is found in a line, for the printed table and a failing cell */
export const says = ({ count, flow, heldBehind, counts, rounds, from, asks }: Seen): string =>
	[
		`shows ${count}`,
		...(flow === 'none'
			? []
			: [`the flow ${flow}${heldBehind === null ? '' : ` behind ${heldBehind}`}`]),
		`counted ${['never', 'once', 'twice'][counts] ?? `${counts} times`}`,
		...(rounds === 0
			? []
			: [
					`everything read again${rounds === 1 ? '' : ` ${rounds} times`}, from a block that holds ${from} of them`
				]),
		...(asks === 0 ? [] : [`the wallet asked${asks === 1 ? '' : ` ${asks} times`}`])
	].join(', ');
