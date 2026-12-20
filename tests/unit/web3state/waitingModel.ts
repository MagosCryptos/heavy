// What is shown of an account's transactions still to be mined, said once as
// plain data: what happened to them, what each count's node answered, and
// what follows from the answers alone. The rule is of the evidence, never of
// how the layer keeps it: a transaction waits when some answer showed it sent
// and none showed it mined, and those that waited have landed when an answer
// leaves none of them.

/** What can happen. Every count is made by a node that has everything, unless the event says which */
export const EVENTS = [
	'one is sent elsewhere',
	'the oldest is mined',
	'a block passes',
	'a block passes, for a node a block behind',
	'a block passes, for a node with no mempool',
	'a block passes, with the node down',
	'one of the app’s own is mined',
	'a flow is built',
	'the wallet switches'
] as const;
export type Event = (typeof EVENTS)[number];

export type Node = 'has everything' | 'a block behind' | 'no mempool' | 'down';

export const nodeOf = (event: Event): Node =>
	event === 'a block passes, for a node a block behind'
		? 'a block behind'
		: event === 'a block passes, for a node with no mempool'
			? 'no mempool'
			: event === 'a block passes, with the node down'
				? 'down'
				: 'has everything';

/** The account's transactions, as the chain has them: how many it has sent, and how many of them are mined */
export interface Truth {
	sent: number;
	mined: number;
}

/** The two readings of a count, as `node` answers them */
export function answers(truth: Truth, node: Node): { pending: number; latest: number } | null {
	if (node === 'down') return null;
	return {
		pending: node === 'no mempool' ? truth.mined : truth.sent,
		latest: node === 'a block behind' ? truth.mined - 1 : truth.mined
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
	flow: 'none' | 'held' | 'on its review' | 'spent' | 'stopped';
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
}

/** How many wait, by what the answers have shown */
export const waits = ({ shownSent, shownMined }: Pick<Standing, 'shownSent' | 'shownMined'>) =>
	Math.max(0, Math.max(0, ...shownSent) - Math.max(0, ...shownMined));

/** The chain as it stands, and nothing shown of it yet but by the first count */
export function begins(truth: Truth): Standing {
	const { pending, latest } = answers(truth, 'has everything')!;
	return {
		truth,
		shownSent: [pending],
		shownMined: [latest],
		unread: [],
		connected: true,
		flow: 'none'
	};
}

// One count of the account, with the app's own read along with it, and, when
// it shows that all that waited have landed, everything read again: the
// count too, which is the second of that event
function counted(
	before: Standing,
	node: Node
): { after: Standing; counts: number; rounds: number } {
	const answer = answers(before.truth, node);
	if (!answer) return { after: before, counts: 1, rounds: 0 };
	const after: Standing = {
		...before,
		shownSent: [...before.shownSent, answer.pending],
		shownMined: [...before.shownMined, answer.latest, ...before.unread],
		unread: []
	};
	if (waits(before) === 0 || waits(after) > 0) return { after, counts: 1, rounds: 0 };
	return {
		after: { ...after, flow: after.flow === 'held' ? 'spent' : after.flow },
		counts: 2,
		rounds: 1
	};
}

/** What `event` makes of `before` */
export function step(
	before: Standing,
	event: Event
): { after: Standing; counts: number; rounds: number } {
	const { truth } = before;
	const nothing = { counts: 0, rounds: 0 };
	switch (event) {
		case 'one is sent elsewhere':
			return { after: { ...before, truth: { ...truth, sent: truth.sent + 1 } }, ...nothing };
		case 'the oldest is mined':
			return {
				after: { ...before, truth: { ...truth, mined: Math.min(truth.sent, truth.mined + 1) } },
				...nothing
			};
		case 'one of the app’s own is mined': {
			// The one it sent last, so every one before it is mined too. All that is
			// shown is read again after it, of whichever account
			const all = truth.sent + 1;
			const after: Standing = {
				...before,
				truth: { sent: all, mined: all },
				unread: [...before.unread, all]
			};
			return before.connected ? counted(after, 'has everything') : { after, counts: 1, rounds: 0 };
		}
		case 'a flow is built': {
			// The wallet has to be on the account for it to be sent
			if (!before.connected) return { after: before, ...nothing };
			const built = counted({ ...before, flow: 'none' }, 'has everything');
			return {
				...built,
				after: { ...built.after, flow: waits(built.after) > 0 ? 'held' : 'on its review' }
			};
		}
		case 'the wallet switches': {
			// What the flow was built from, or is held behind, is the account before's
			const flow =
				before.flow === 'held' || before.flow === 'on its review' ? 'stopped' : before.flow;
			const after = { ...before, connected: !before.connected, flow } as const;
			return after.connected ? counted(after, 'has everything') : { after, counts: 1, rounds: 0 };
		}
		default:
			// A block: those waiting are counted again, for as long as some are
			return before.connected && waits(before) > 0
				? counted(before, nodeOf(event))
				: { after: before, ...nothing };
	}
}

/** What whoever looks finds of a standing */
export const found = ({ after, counts, rounds }: ReturnType<typeof step>): Seen => ({
	count: after.connected ? waits(after) : 0,
	flow: after.flow,
	heldBehind: after.flow === 'held' ? waits(after) : null,
	counts,
	rounds
});

/** What is found in a line, for the printed table and a failing cell */
export const says = ({ count, flow, heldBehind, counts, rounds }: Seen): string =>
	[
		`shows ${count}`,
		...(flow === 'none'
			? []
			: [`the flow ${flow}${heldBehind === null ? '' : ` behind ${heldBehind}`}`]),
		`counted ${['never', 'once', 'twice'][counts] ?? `${counts} times`}`,
		...(rounds === 0 ? [] : [`everything read again${rounds === 1 ? '' : ` ${rounds} times`}`])
	].join(', ');
