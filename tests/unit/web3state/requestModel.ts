// A request to a source that is no node of the chain (a subgraph, an API),
// made through `sharedRequest` (calls.ts), said once, as plain data and one
// function: the facts it depends on, and what each of those who ask is
// handed, by which sending of the request, naming which floor (`expected`).
// `requestTable.test.ts` builds every combination of the facts, walks the
// real `sharedRequest` through each, and fails where the two disagree;
// `requestTable.md` is the same, printed.

/** How the source stands to a floor: when it reaches the block (ms after the first ask), and whether it answers then */
export type Source =
	| 'has the block'
	| 'reaches it after 0.75 s'
	| 'reaches it after 2.75 s'
	| 'reaches it after 11.75 s'
	| 'reaches it after 12.25 s'
	| 'never reaches it'
	| 'fails for another reason'
	| 'reaches it after 0.75 s, then fails for another reason';

/** What happens half a second after the first ask */
export type Meanwhile =
	| 'nothing'
	| 'a later transaction is mined'
	| 'one sent from elsewhere is found to have landed'
	| 'the chain is changed'
	| 'the chain is asked anew'
	| 'everything is read again, with no block named';

/** Who asks: one reader, two in the same turn, or a second one half a second later */
export type Askers = 'one' | 'two at once' | 'a second half a second later';

export interface Facts {
	/** A transaction of the app's was mined before anyone asked */
	floor: boolean;
	source: Source;
	meanwhile: Meanwhile;
	askers: Askers;
}

/** One sending of the request: when, on which chain, naming which floor */
export interface Sent {
	at: number;
	chain: number;
	floor: number | null;
}

/** How it ended for one who asked: answered by which sending, or failed, and when */
export type Ended =
	{ answeredBy: number; at: number } | { failed: 'not reached' | 'another reason'; at: number };

export interface Outcome {
	sent: Sent[];
	askers: Ended[];
}

export const SOURCES: readonly Source[] = [
	'has the block',
	'reaches it after 0.75 s',
	'reaches it after 2.75 s',
	'reaches it after 11.75 s',
	'reaches it after 12.25 s',
	'never reaches it',
	'fails for another reason',
	'reaches it after 0.75 s, then fails for another reason'
];
export const MEANWHILE: readonly Meanwhile[] = [
	'nothing',
	'a later transaction is mined',
	'one sent from elsewhere is found to have landed',
	'the chain is changed',
	'the chain is asked anew',
	'everything is read again, with no block named'
];
export const ASKERS: readonly Askers[] = ['one', 'two at once', 'a second half a second later'];

/** Every combination of the facts */
export function everyFacts(): Facts[] {
	const all: Facts[] = [];
	for (const floor of [true, false])
		for (const source of SOURCES)
			for (const meanwhile of MEANWHILE)
				for (const askers of ASKERS) all.push({ floor, source, meanwhile, askers });
	return all;
}

/** The block the first transaction was mined in, and the one a later one is, or is found by */
export const MINED = 100;
export const MINED_LATER = 101;
/** When the second reader asks, and what happens meanwhile happens just before */
export const LATER = 500;

const REACHES: Record<Source, number> = {
	'has the block': 0,
	'reaches it after 0.75 s': 750,
	'reaches it after 2.75 s': 2_750,
	'reaches it after 11.75 s': 11_750,
	'reaches it after 12.25 s': 12_250,
	'never reaches it': Infinity,
	'fails for another reason': 0,
	'reaches it after 0.75 s, then fails for another reason': 750
};
// The later block is reached this long after the first
const LATER_BLOCK_MS = 2_000;

/** What the source answers a sending with: its answer, that it has not reached the floor, or another failure */
export function answers(
	source: Source,
	sent: Sent
): 'the answer' | 'not reached' | 'another reason' {
	// With no floor named there is nothing to be behind
	const reaches =
		sent.floor === null ? 0 : REACHES[source] + (sent.floor === MINED_LATER ? LATER_BLOCK_MS : 0);
	if (sent.at < reaches) return 'not reached';
	return source.includes('fails') ? 'another reason' : 'the answer';
}

export class RequestModel {
	constructor(
		/** The block time, in ms: how long a source behind the floor is asked again */
		readonly blockTime: number,
		/** How long between two askings, in ms */
		readonly again: number
	) {}

	expected(facts: Facts): Outcome {
		const sent: Sent[] = [];
		// One request: its sendings from when it began, until it is answered,
		// fails, or the source is still behind when a block's time has passed
		const request = (began: number, chain: number, floor: number | null) => {
			const sendings: Sent[] = [];
			for (let at = began; ; at += this.again) {
				const sending = { at, chain, floor };
				sendings.push(sending);
				const answer = answers(facts.source, sending);
				if (answer === 'the answer') return { sendings, ended: { answer: sending, at } };
				if (answer === 'another reason' || at >= began + this.blockTime)
					return { sendings, ended: { failed: answer, at } };
			}
		};

		const first = request(0, 1, facts.floor ? MINED : null);
		const requests = [first];
		// Each reader: the request that answers it, and when it asked
		const asked = [{ ...first, since: 0 }];
		if (facts.askers === 'two at once') asked.push({ ...first, since: 0 });
		if (facts.askers === 'a second half a second later') {
			const { meanwhile } = facts;
			const chain = meanwhile === 'the chain is changed' ? 2 : 1;
			const floor =
				chain === 2
					? null
					: meanwhile === 'a later transaction is mined' ||
						  meanwhile === 'one sent from elsewhere is found to have landed'
						? MINED_LATER
						: facts.floor
							? MINED
							: null;
			// Answered by the first request while it is the same request (the
			// chain and the floor), nothing has had the chain asked anew, and it
			// has not failed: a failure is kept for nobody
			const same =
				chain === 1 &&
				floor === (facts.floor ? MINED : null) &&
				meanwhile !== 'the chain is asked anew' &&
				meanwhile !== 'everything is read again, with no block named';
			const failedBy = 'failed' in first.ended && first.ended.at < LATER;
			if (same && !failedBy) asked.push({ ...first, since: LATER });
			else {
				const second = request(LATER, chain, floor);
				requests.push(second);
				asked.push({ ...second, since: LATER });
			}
		}

		for (const each of requests) sent.push(...each.sendings);
		sent.sort((a, b) => a.at - b.at);
		return {
			sent,
			// One who asks for what is answered already is handed it as it asks
			askers: asked.map(({ ended, since }) =>
				ended.answer
					? { answeredBy: sent.indexOf(ended.answer) + 1, at: Math.max(ended.at, since) }
					: { failed: ended.failed as 'not reached' | 'another reason', at: ended.at }
			)
		};
	}
}

const seconds = (ms: number) => `${ms / 1000} s`;

/** The outcome in a line, for the printed table and a failing cell */
export function says(outcome: Outcome): string {
	const sent = outcome.sent.map(
		(each) =>
			`${seconds(each.at)}${each.chain === 1 ? '' : ' on the other chain'} ${each.floor === null ? 'no floor' : `floor ${each.floor}`}`
	);
	const askers = outcome.askers.map((ended) =>
		'answeredBy' in ended
			? `answered at ${seconds(ended.at)} by sending ${ended.answeredBy}`
			: `failed at ${seconds(ended.at)}: ${ended.failed}`
	);
	return `sent ${sent.length}x [${sent.join(' | ')}]; ${askers.join('; ')}`;
}

/** The facts in a line */
export function describes(facts: Facts): string {
	return [
		facts.floor ? `a transaction mined in block ${MINED}` : 'no transaction mined',
		`the source ${facts.source}`,
		`meanwhile: ${facts.meanwhile}`,
		`asked by ${facts.askers}`
	].join('; ');
}
