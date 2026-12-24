import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createConfig, type Config } from '@wagmi/core';
import { mainnet } from '@wagmi/core/chains';
import {
	custom,
	decodeFunctionData,
	encodeErrorResult,
	encodeFunctionResult,
	http,
	multicall3Abi,
	parseAbi,
	zeroAddress,
	type Address,
	type Hex,
	type Transport
} from 'viem';
import { readContract, readContracts, simulateRead } from '#lib/web3state/chain.js';
import { config as settings, configure } from '#lib/web3state/config.js';
import { emptyCache } from '#lib/web3state/testing.svelte.js';

/**
 * Whose words of a block the layer goes by. A node that does not hold the
 * block a read names says so and is asked again, six times, and one that goes
 * on saying the block is not part of the chain has the head asked for anew.
 * The same words reach the layer from two others, who say nothing of the
 * node: a contract, as the reason of its revert, and the call itself, whose
 * arguments viem puts in the message of whatever the call failed with. Each
 * is said here by each of them, to every kind of read that names the block,
 * through the real viem and wagmi over a node the test scripts, and what the
 * node was then asked must be what the rule says. Until 2026-12-24 the layer
 * tested the text of the whole failure, so all three were the node's.
 */

// What a node says of a block it does not hold yet (geth, erigon, besu), and
// of one it does not count part of the chain
const LACKS = [
	'header not found',
	'header for hash not found',
	'block not found',
	'unknown block'
] as const;
const LEFT = [`hash 0x${'7'.repeat(64)} is not currently canonical`, 'not canonical'] as const;
const PHRASES = [...LACKS, ...LEFT];

const SPEAKERS = [
	'the node, with code -32000',
	'the node, with code -32001',
	// Which viem words as a revert, with the node's text for its reason
	'the node, with code -32603',
	'the contract, as the reason of its revert',
	// As a node that passes on the reason alone, with the revert's data
	'the contract, as the reason of its revert, in the node’s bare words',
	// As a node that hands back no data words a revert
	'the contract, in a node’s words for a revert, with no data',
	'the call itself, in an argument, where it failed for a rate limit'
] as const;
type Speaker = (typeof SPEAKERS)[number];

const ROUTES = [
	'a call alone',
	'a call, merged',
	'a batch, merged',
	'a batch alone',
	'a simulation'
] as const;
type Route = (typeof ROUTES)[number];

const TRANSPORTS = ['an EIP-1193 provider', 'HTTP'] as const;
type Over = (typeof TRANSPORTS)[number];

// The rule: only the node's own words are heard
function expected(speaker: Speaker, phrase: string): { asked: number; headAskedAnew: boolean } {
	if (!speaker.startsWith('the node')) return { asked: 1, headAskedAnew: false };
	// Once, and the six times more a node is given to come to hold the block
	return { asked: 7, headAskedAnew: (LEFT as readonly string[]).includes(phrase) };
}

// A read that goes out in an aggregate3 has its revert as data, in no node's
// words: the two that are a node's wording of one are of a call sent alone
const NODES_WORDING: readonly Speaker[] = [
	'the contract, as the reason of its revert, in the node’s bare words',
	'the contract, in a node’s words for a revert, with no data'
];
const exists = (speaker: Speaker, route: Route) =>
	!NODES_WORDING.includes(speaker) || route === 'a call alone' || route === 'a simulation';

const MULTICALL = mainnet.contracts.multicall3.address.toLowerCase();
const TOKEN: Address = '0x00000000000000000000000000000000000000aa';
const hex = (value: bigint): Hex => `0x${value.toString(16)}`;
const resolver = parseAbi(['function resolve(string) view returns (uint256)']);
const MULTICALL_ABI = [
	...multicall3Abi,
	{
		type: 'function',
		name: 'getBlockNumber',
		stateMutability: 'view',
		inputs: [],
		outputs: [{ name: 'blockNumber', type: 'uint256' }]
	}
] as const;
const REASON = [{ type: 'error', name: 'Error', inputs: [{ name: 'reason', type: 'string' }] }];
const answered = encodeFunctionResult({ abi: resolver, functionName: 'resolve', result: 5n });

// The node: what it says to a request that carries the token's call, and how
// often it was asked for one and for its head
let says: { speaker: Speaker; phrase: string } | null = null;
let asked = { read: 0, head: 0 };

function failure(): { code: number; message: string; data?: Hex } {
	const { speaker, phrase } = says!;
	switch (speaker) {
		case 'the node, with code -32000':
			return { code: -32000, message: phrase };
		case 'the node, with code -32001':
			return { code: -32001, message: phrase };
		case 'the node, with code -32603':
			return { code: -32603, message: `Internal error: ${phrase}` };
		case 'the contract, as the reason of its revert':
			return {
				code: 3,
				message: `execution reverted: ${phrase}`,
				data: encodeErrorResult({ abi: REASON, errorName: 'Error', args: [phrase] })
			};
		case 'the contract, as the reason of its revert, in the node’s bare words':
			return {
				code: 3,
				message: phrase,
				data: encodeErrorResult({ abi: REASON, errorName: 'Error', args: [phrase] })
			};
		case 'the contract, in a node’s words for a revert, with no data':
			return { code: -32000, message: `execution reverted: ${phrase}` };
		case 'the call itself, in an argument, where it failed for a rate limit':
			return { code: -32005, message: 'rate limited' };
	}
}

function answer(method: string, params: readonly unknown[]): unknown {
	switch (method) {
		case 'eth_chainId':
			return hex(1n);
		case 'eth_getBlockByNumber':
			asked.head++;
			return {
				number: hex(7n),
				hash: `0x${'7'.repeat(64)}`,
				parentHash: `0x${'6'.repeat(64)}`,
				timestamp: hex(84n),
				gasLimit: hex(30_000_000n),
				gasUsed: hex(0n),
				transactions: []
			};
		case 'eth_call': {
			asked.read++;
			const { to, data } = params[0] as { to: Address; data: Hex };
			if (to.toLowerCase() !== MULTICALL) {
				if (says) throw failure();
				return answered;
			}
			// The contract's words are one call's outcome; anyone else's fail the request
			const reverts = says?.speaker === 'the contract, as the reason of its revert';
			if (says && !reverts) throw failure();
			const calls = decodeFunctionData({ abi: MULTICALL_ABI, data }).args![0] as readonly {
				target: Address;
			}[];
			return encodeFunctionResult({
				abi: multicall3Abi,
				functionName: 'aggregate3',
				result: calls.map(({ target }) => {
					if (target.toLowerCase() === MULTICALL)
						return {
							success: true,
							returnData: encodeFunctionResult({
								abi: MULTICALL_ABI,
								functionName: 'getBlockNumber',
								result: 7n
							})
						};
					return reverts
						? { success: false, returnData: failure().data! }
						: { success: true, returnData: answered };
				})
			});
		}
	}
	throw { code: -32601, message: `${method} is not scripted` };
}

const TRANSPORT: Record<Over, Transport> = {
	'an EIP-1193 provider': custom(
		{
			async request({ method, params }: { method: string; params?: unknown }) {
				try {
					return answer(method, (params as unknown[] | undefined) ?? []);
				} catch (said) {
					const { code, message, data } = said as ReturnType<typeof failure>;
					throw Object.assign(new Error(message), { code, data });
				}
			}
		},
		{ retryCount: 0 }
	),
	HTTP: http('https://rpc.example', {
		retryCount: 0,
		fetchFn: async (_url, init) => {
			const { id, method, params } = JSON.parse(init!.body as string);
			try {
				return Response.json({ jsonrpc: '2.0', id, result: answer(method, params ?? []) });
			} catch (error) {
				return Response.json({ jsonrpc: '2.0', id, error });
			}
		}
	})
};

const configOf = (transport: Over, merges: boolean): Config =>
	createConfig({
		chains: [mainnet],
		...(merges ? {} : { batch: { multicall: false } }),
		transports: { [mainnet.id]: TRANSPORT[transport] }
	});
const CONFIG = new Map(
	TRANSPORTS.flatMap((transport) =>
		[true, false].map((merges) => [`${transport} ${merges}`, configOf(transport, merges)] as const)
	)
);

// The read, of `text`, and whether it failed
async function failed(route: Route, text: string): Promise<boolean> {
	const call = { address: TOKEN, abi: resolver, functionName: 'resolve', args: [text] } as const;
	const ended = (() => {
		switch (route) {
			case 'a call alone':
			case 'a call, merged':
				return readContract(call).then(
					() => false,
					() => true
				);
			case 'a batch, merged':
			case 'a batch alone':
				return readContracts({ contracts: [call] }).then(
					([outcome]) => outcome!.status === 'failure',
					() => true
				);
			case 'a simulation':
				return simulateRead({ ...call, account: zeroAddress } as never).then(
					() => false,
					() => true
				);
		}
	})();
	// Past the six times a node is asked again, and within the block
	await vi.advanceTimersByTimeAsync(settings.blockTimeMs / 4);
	return ended;
}

const cells = TRANSPORTS.flatMap((transport) =>
	ROUTES.flatMap((route) =>
		SPEAKERS.flatMap((speaker) =>
			exists(speaker, route) ? PHRASES.map((phrase) => ({ transport, route, speaker, phrase })) : []
		)
	)
);

describe('the table of whose words of a block the layer goes by', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		emptyCache();
		says = null;
		asked = { read: 0, head: 0 };
	});

	afterEach(() => {
		emptyCache();
		vi.useRealTimers();
	});

	it('has a cell for every transport, kind of read, speaker and phrase', () => {
		expect(cells.length).toBe(
			TRANSPORTS.length * (ROUTES.length * SPEAKERS.length - 2 * 3) * PHRASES.length
		);
		expect(cells.length).toBe(348);
	});

	it.each(cells)(
		'over $transport, $route: "$phrase" said by $speaker',
		async ({ transport, route, speaker, phrase }) => {
			const merges = route === 'a call, merged' || route === 'a batch, merged';
			configure({ wagmi: CONFIG.get(`${transport} ${merges}`)! });
			const inTheCall = speaker.startsWith('the call itself');
			says = { speaker, phrase };

			const itFailed = await failed(route, inTheCall ? phrase : 'a name');

			const then = { ...asked };
			// What is read next, within the block, asks for the head only where it was taken away
			says = null;
			await failed(route === 'a simulation' ? 'a call alone' : route, 'another name');
			expect({
				failed: itFailed,
				asked: then.read,
				headAskedAnew: asked.head - then.head === 1
			}).toEqual({ failed: true, ...expected(speaker, phrase) });
		}
	);
});
