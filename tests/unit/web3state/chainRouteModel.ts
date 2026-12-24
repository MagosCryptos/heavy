// How a read of the chain goes out (chain.ts), said once, as plain data and
// one function: the chain's client, the kind of read, the block it names,
// and what is sent for it (`expected`). `chainRouteTable.test.ts` builds
// every combination, makes the read through the real chain.ts, and fails
// where what was sent differs; `chainRouteTable.md` is the same, printed, and
// is the statement of which reads have their block confirmed.

/** The client wagmi holds for the chain */
export type Client =
	| 'batches through Multicall3'
	| 'has Multicall3 and batches nothing'
	| 'has no Multicall3'
	| 'none';

export type Kind =
	| 'a plain call'
	| 'a call that names who makes it'
	| 'a batch of two calls'
	| 'a batch of two calls that names who makes them'
	| 'a balance'
	| 'a count of an account’s mined transactions'
	| 'the code at an address'
	| 'a simulation';

/** The block the read names itself */
export type Named = 'no block' | 'its own number' | 'its own tag' | 'its own hash';

/** The function a read goes out through */
export type By =
	| "wagmi's readContracts"
	| "wagmi's readContract"
	| "wagmi's simulateContract"
	| "wagmi's getBalance"
	| "viem's getBalance"
	| "wagmi's getTransactionCount"
	| "viem's getTransactionCount"
	| "wagmi's getBytecode"
	| "viem's getCode"
	| "viem's multicall";

export interface Sent {
	by: By;
	times: number;
	/** The block each sending names */
	names:
		| "the pin's hash, and to refuse a block that left the chain"
		| "the pin's number"
		| 'the block it named';
	/** Multicall3 is asked, in the same request, which block it was answered at */
	confirmed: boolean;
	/** The head was asked for, to know the pin */
	headAsked: boolean;
}

export const CLIENTS: readonly Client[] = [
	'batches through Multicall3',
	'has Multicall3 and batches nothing',
	'has no Multicall3',
	'none'
];
export const KINDS: readonly Kind[] = [
	'a plain call',
	'a call that names who makes it',
	'a batch of two calls',
	'a batch of two calls that names who makes them',
	'a balance',
	'a count of an account’s mined transactions',
	'the code at an address',
	'a simulation'
];
export const NAMED: readonly Named[] = [
	'no block',
	'its own number',
	'its own tag',
	'its own hash'
];

// The function of wagmi's that each kind of read is, sent as it was asked
const OWN: Record<Kind, By> = {
	'a plain call': "wagmi's readContract",
	'a call that names who makes it': "wagmi's readContract",
	'a batch of two calls': "wagmi's readContracts",
	'a batch of two calls that names who makes them': "wagmi's readContracts",
	'a balance': "wagmi's getBalance",
	'a count of an account’s mined transactions': "wagmi's getTransactionCount",
	'the code at an address': "wagmi's getBytecode",
	'a simulation': "wagmi's simulateContract"
};

const BATCHES: readonly Kind[] = [
	'a batch of two calls',
	'a batch of two calls that names who makes them'
];

/** The route a read takes, as chain.ts names it; 'as asked' for one that names its own block */
export function route(client: Client, kind: Kind, named: Named) {
	// wagmi's readContracts falls back to single reads on a chain with no
	// Multicall3, and drops a hash: the layer sends each call itself
	if (named !== 'no block')
		return BATCHES.includes(kind) && client === 'has no Multicall3' ? 'each alone' : 'as asked';
	const merges = client === 'batches through Multicall3';
	switch (kind) {
		case 'a plain call':
			return merges ? 'merged' : 'alone';
		case 'a batch of two calls':
			return merges ? 'merged' : client === 'has no Multicall3' ? 'each alone' : 'alone';
		// viem merges no call that names more than itself
		case 'a batch of two calls that names who makes them':
			return client === 'has no Multicall3' ? 'each alone' : 'alone';
		case 'a balance':
			return merges ? 'merged' : client === 'none' ? 'at the number' : 'alone';
		// No contract can say it, so nothing carries it but a request of its own
		case 'a count of an account’s mined transactions':
		// Multicall3 has no call that says it
		case 'the code at an address':
			return client === 'none' ? 'at the number' : 'alone';
		case 'a call that names who makes it':
		case 'a simulation':
			return 'alone';
	}
}

/** What is sent for the read; null where there is no such read (a balance and a code name no hash, a count no block) */
export function expected(client: Client, kind: Kind, named: Named): Sent | null {
	if (kind === 'a balance' && named === 'its own hash') return null;
	if (kind === 'the code at an address' && named === 'its own hash') return null;
	if (kind === 'a count of an account’s mined transactions' && named !== 'no block') return null;
	const hash = "the pin's hash, and to refuse a block that left the chain" as const;
	const taken = route(client, kind, named);
	switch (taken) {
		// Sent as it was asked, by wagmi's own function, at the block it names:
		// no head is asked for, and nothing is confirmed
		case 'as asked':
			return {
				by: OWN[kind],
				times: 1,
				names: 'the block it named',
				confirmed: false,
				headAsked: false
			};
		// Through Multicall3, with the tick's other reads, and confirmed
		case 'merged':
			return {
				by: "viem's multicall",
				times: 1,
				names: hash,
				confirmed: true,
				headAsked: true
			};
		case 'each alone':
			return {
				by: "wagmi's readContract",
				times: 2,
				names: named === 'no block' ? hash : 'the block it named',
				confirmed: false,
				headAsked: named === 'no block'
			};
		case 'at the number':
			return {
				by: OWN[kind],
				times: 1,
				names: "the pin's number",
				confirmed: false,
				headAsked: true
			};
		case 'alone':
			return {
				// By viem's own function where wagmi's takes no hash
				by:
					kind === 'a balance'
						? "viem's getBalance"
						: kind === 'a count of an account’s mined transactions'
							? "viem's getTransactionCount"
							: kind === 'the code at an address'
								? "viem's getCode"
								: OWN[kind],
				times: 1,
				names: hash,
				confirmed: false,
				headAsked: true
			};
	}
}

/** What was sent, in a line */
export function says(sent: Sent): string {
	return [
		`${sent.by}${sent.times === 1 ? '' : `, ${sent.times} times`}`,
		`naming ${sent.names}`,
		sent.confirmed ? 'the block confirmed' : 'the block not confirmed',
		sent.headAsked ? 'the head asked for' : 'no head asked for'
	].join('; ');
}
