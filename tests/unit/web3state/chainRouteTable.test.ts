import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Config } from '@wagmi/core';
import { erc20Abi, zeroAddress } from 'viem';

const { sent, PIN } = vi.hoisted(() => ({
	// The head as the chain reports it: what every read that names no block is made at
	PIN: { number: 7n, hash: `0x${'7'.repeat(64)}` as `0x${string}` },
	sent: {
		getBlock: vi.fn(),
		getClient: vi.fn((): unknown => undefined),
		readContract: vi.fn(),
		readContracts: vi.fn(),
		getBalance: vi.fn(),
		simulateContract: vi.fn(),
		getTransactionCount: vi.fn(),
		getBytecode: vi.fn(),
		balanceOf: vi.fn(),
		transactionCountOf: vi.fn(),
		codeOf: vi.fn(),
		multicall: vi.fn()
	}
}));

vi.mock('@wagmi/core', () => sent);
vi.mock('viem/actions', () => ({
	getBalance: sent.balanceOf,
	getTransactionCount: sent.transactionCountOf,
	getCode: sent.codeOf,
	multicall: sent.multicall
}));

import {
	getBalance,
	getBytecode,
	minedCount,
	readContract,
	readContracts,
	simulateRead
} from '#lib/web3state/chain.js';
import { config as settings, configure } from '#lib/web3state/config.js';
import { emptyCache } from '#lib/web3state/testing.svelte.js';
import { Web3ReadError } from '#lib/web3state/web3ReadError.js';
import {
	CLIENTS,
	KINDS,
	NAMED,
	expected,
	route,
	says,
	type By,
	type Client,
	type Kind,
	type Named,
	type Sent
} from './chainRouteModel.js';

/**
 * The table of how a read of the chain goes out: every kind of read, through
 * every kind of client, naming a block of its own or none, is made through
 * the real chain.ts, and what was sent for it must be what the model says
 * (chainRouteModel.ts): through which function, how many times, naming which
 * block, and whether the block it was answered at was confirmed. The second
 * table is what becomes of a merged read for each thing a node can answer
 * its request with.
 */

const config = { chains: [] } as unknown as Config;
configure({ wagmi: config });
const TOKEN = '0x00000000000000000000000000000000000000aa';
const ALICE = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';
const BOB = '0x00000000000000000000000000000000000000b0';
const MULTICALL = '0xcA11bde05977b3631167028862bE2a173976CA11';

const chain = { id: 1, nativeCurrency: { decimals: 18, symbol: 'ETH' } };
const CLIENT: Record<Client, unknown> = {
	'batches through Multicall3': {
		chain: { ...chain, contracts: { multicall3: { address: MULTICALL } } },
		batch: { multicall: true }
	},
	'has Multicall3 and batches nothing': {
		chain: { ...chain, contracts: { multicall3: { address: MULTICALL } } }
	},
	'has no Multicall3': { chain },
	none: undefined
};

const balanceOf = (account: `0x${string}`) =>
	({ address: TOKEN, abi: erc20Abi, functionName: 'balanceOf', args: [account] }) as const;

// The block a read names itself
const OWN_BLOCK: Record<Exclude<Named, 'no block'>, Record<string, unknown>> = {
	'its own number': { blockNumber: 3n },
	'its own tag': { blockTag: 'pending' },
	'its own hash': { blockHash: `0x${'3'.repeat(64)}` }
};

// How the node answers each request of merged reads, in turn (the last one
// for every request after)
type Answered =
	| 'at the block'
	| 'at another block'
	| 'that it lacks the block'
	| 'with no answer'
	| 'without its block';
let answered: Answered[] = ['at the block'];
// What the read itself is answered with
let reverts = false;
const REVERT = 'execution reverted';
const LACKS = 'RPC Request failed.\nDetails: header not found';
const LIMITED = 'HTTP request failed. Status: 429';
const UNSAID = 'The contract function "getBlockNumber" returned no data ("0x").';

// What the mocks were sent, a line for each sending
let log: { by: By; parameters: Record<string, unknown>; confirmed: boolean }[] = [];
const asksItsBlock = (contract: unknown) =>
	(contract as { functionName: string }).functionName === 'getBlockNumber';
const record = (by: By, parameters: Record<string, unknown>) => {
	const contracts = (parameters.contracts ?? []) as unknown[];
	log.push({ by, parameters, confirmed: contracts.some(asksItsBlock) });
	return contracts;
};

// As viem says how each call of a request ended: a request that failed is
// every call's failure, the same one
const failure = (error: Error) => ({ status: 'failure', error });
function outcomesOf(contracts: unknown[], how: Answered) {
	const failed =
		how === 'that it lacks the block' ? LACKS : how === 'with no answer' ? LIMITED : null;
	if (failed) {
		const each = failure(new Error(failed));
		return contracts.map(() => each);
	}
	return contracts.map((contract) => {
		if (!asksItsBlock(contract))
			return reverts ? failure(new Error(REVERT)) : { status: 'success', result: 5n };
		if (how === 'without its block') return failure(new Error(UNSAID));
		return { status: 'success', result: how === 'at the block' ? PIN.number : PIN.number + 1n };
	});
}

function answer() {
	sent.getBlock.mockImplementation(async () => PIN);
	sent.readContract.mockImplementation(async (_config, parameters) => {
		record("wagmi's readContract", parameters);
		return 5n;
	});
	sent.readContracts.mockImplementation(async (_config, parameters) =>
		record("wagmi's readContracts", parameters).map(() => ({ status: 'success', result: 5n }))
	);
	sent.multicall.mockImplementation(async (_client, parameters) => {
		const contracts = record("viem's multicall", parameters);
		return outcomesOf(contracts, answered[Math.min(log.length, answered.length) - 1]!);
	});
	sent.getBalance.mockImplementation(async (_config, parameters) => {
		record("wagmi's getBalance", parameters);
		return { decimals: 18, symbol: 'ETH', value: 5n };
	});
	sent.balanceOf.mockImplementation(async (_client, parameters) => {
		record("viem's getBalance", parameters);
		return 5n;
	});
	sent.getTransactionCount.mockImplementation(async (_config, parameters) => {
		record("wagmi's getTransactionCount", parameters);
		return 5;
	});
	sent.transactionCountOf.mockImplementation(async (_client, parameters) => {
		record("viem's getTransactionCount", parameters);
		return 5;
	});
	sent.getBytecode.mockImplementation(async (_config, parameters) => {
		record("wagmi's getBytecode", parameters);
		return '0x60';
	});
	sent.codeOf.mockImplementation(async (_client, parameters) => {
		record("viem's getCode", parameters);
		return '0x60';
	});
	sent.simulateContract.mockImplementation(async (_config, parameters) => {
		record("wagmi's simulateContract", parameters);
		return { result: 5n };
	});
}

// The read of `kind`, made through the layer, naming `block` if any
function make(kind: Kind, block: Record<string, unknown> = {}): Promise<unknown> {
	switch (kind) {
		case 'a plain call':
			return readContract({ ...balanceOf(ALICE), ...block } as never);
		case 'a call that names who makes it':
			return readContract({ ...balanceOf(ALICE), account: BOB, ...block } as never);
		case 'a batch of two calls':
			return readContracts({
				contracts: [balanceOf(ALICE), balanceOf(BOB)],
				...block
			} as never);
		case 'a batch of two calls that names who makes them':
			return readContracts({
				contracts: [balanceOf(ALICE), balanceOf(BOB)],
				account: BOB,
				...block
			} as never);
		case 'a balance':
			return getBalance({ address: ALICE, ...block } as never);
		case 'a count of an account’s mined transactions':
			return minedCount({ address: ALICE, chainId: 1 });
		case 'the code at an address':
			return getBytecode({ address: TOKEN, ...block } as never);
		// As the app's simulations do: wagmi's needs a connected wallet otherwise
		case 'a simulation':
			return simulateRead({
				...balanceOf(ALICE),
				account: zeroAddress,
				...block
			} as never);
	}
}

// What was sent for the read, as the model says it
function wasSent(named: Named): Sent | string {
	const by = new Set(log.map((each) => each.by));
	if (by.size !== 1) return `sent through ${[...by].join(' and ') || 'nothing'}`;
	const names = new Set(
		log.map(({ parameters }) => {
			const { blockHash, blockNumber, blockTag, requireCanonical } = parameters;
			if (named !== 'no block') {
				const [name, value] = Object.entries(OWN_BLOCK[named])[0]!;
				return parameters[name] === value && requireCanonical === undefined
					? 'the block it named'
					: 'another block than it named';
			}
			if (blockHash === PIN.hash && requireCanonical === true && blockNumber === undefined)
				return "the pin's hash, and to refuse a block that left the chain";
			if (blockNumber === PIN.number && blockHash === undefined && blockTag === undefined)
				return "the pin's number";
			return 'no block of the pin';
		})
	);
	if (names.size !== 1) return `naming ${[...names].join(' and ')}`;
	return {
		by: [...by][0]!,
		times: log.length,
		names: [...names][0] as Sent['names'],
		confirmed: log.every((each) => each.confirmed),
		headAsked: sent.getBlock.mock.calls.length > 0
	};
}

describe('the table of how a read of the chain goes out', () => {
	const chainBefore = settings.chain;

	beforeEach(() => {
		vi.clearAllMocks();
		log = [];
		answered = ['at the block'];
		reverts = false;
		answer();
	});

	afterEach(() => {
		emptyCache();
		configure({ chain: chainBefore });
		vi.useRealTimers();
	});

	const cells = CLIENTS.flatMap((client) =>
		KINDS.flatMap((kind) => NAMED.map((named) => ({ client, kind, named })))
	);

	it('has a cell for every client, kind of read and block named', () => {
		expect(cells.length).toBe(128);
		expect(
			cells.filter((cell) => expected(cell.client, cell.kind, cell.named) === null).length
		).toBe(20);
	});

	it.each(cells.filter((cell) => expected(cell.client, cell.kind, cell.named) !== null))(
		'a client that $client: $kind that names $named',
		async ({ client, kind, named }) => {
			sent.getClient.mockReturnValue(CLIENT[client]);

			await make(kind, named === 'no block' ? {} : OWN_BLOCK[named]);

			const was = wasSent(named);
			expect(typeof was === 'string' ? was : says(was)).toBe(says(expected(client, kind, named)!));
		}
	);

	// Every merged read goes out by the one route, so what belongs to it
	// belongs to each of them
	describe('a request of merged reads', () => {
		const merged = ['a plain call', 'a batch of two calls', 'a balance'] as const;
		const calls = (at = 0) =>
			(log[at]!.parameters.contracts as { functionName: string }[]).map(
				(each) => each.functionName
			);

		beforeEach(() => {
			sent.getClient.mockReturnValue(CLIENT['batches through Multicall3']);
		});

		it('carries all of a tick, and asks which block it is answered at', async () => {
			await Promise.all(merged.map((kind) => make(kind)));

			expect(log.length).toBe(1);
			expect(log[0]!.parameters).toMatchObject({ blockHash: PIN.hash, requireCanonical: true });
			expect(calls().toSorted()).toEqual([
				'balanceOf',
				'balanceOf',
				'getBlockNumber',
				'getEthBalance'
			]);
			expect(log[0]!.parameters.contracts).toContainEqual({
				abi: expect.anything(),
				address: MULTICALL,
				functionName: 'getBlockNumber'
			});
		});

		it('is another for the reads of another tick, which asks again', async () => {
			await make('a plain call');
			await make('a balance');

			expect(log.map((each) => each.confirmed)).toEqual([true, true]);
		});

		it("does not ask on a chain whose Multicall3 says another chain's block", async () => {
			configure({ chain: { id: () => 1, confirmsBlock: (chainId) => chainId !== 1 } });

			await Promise.all(merged.map((kind) => make(kind)));

			expect(log.length).toBe(1);
			expect(log[0]!.confirmed).toBe(false);
		});

		// The chain a read names is the one whose Multicall3 answers it
		it('asks or not by the chain of the read, whichever chain the app reads', async () => {
			configure({ chain: { id: () => 1, confirmsBlock: (chainId) => chainId !== 5 } });
			await readContract({ ...balanceOf(ALICE), chainId: 5 } as never);
			expect(log.map((each) => each.confirmed)).toEqual([false]);

			configure({ chain: { id: () => 5, confirmsBlock: (chainId) => chainId !== 5 } });
			await readContract({ ...balanceOf(BOB), chainId: 1 } as never);
			expect(log.map((each) => each.confirmed)).toEqual([false, true]);
		});

		it('asks on the chains the app says nothing of', async () => {
			configure({ chain: { id: () => 1, confirmsBlock: (chainId) => chainId !== 5 } });

			await make('a plain call');

			expect(log.map((each) => each.confirmed)).toEqual([true]);
		});

		// What a node can answer it with, by when it comes right: at once, at
		// the second asking, at the seventh and last, or never
		const answers = (
			[
				'at another block',
				'that it lacks the block',
				'with no answer',
				'without its block'
			] as const
		).flatMap((wrong) =>
			([1, 2, 7, Infinity] as const).flatMap((rightAt) =>
				merged.flatMap((kind) =>
					[false, true].flatMap((reverting) =>
						[true, false].map((asks) => ({ wrong, rightAt, kind, reverting, asks }))
					)
				)
			)
		);

		// What a request answered at another block has failed with at last: the
		// layer's own error, which says so by its reason; every other failure
		// is what the node or the contract said
		const ELSEWHERE = 'The node answered at block 8, where it was asked at block 7';
		const thrownAs = (failed: string) =>
			failed === ELSEWHERE
				? new Web3ReadError('answeredAtAnotherBlock', failed)
				: new Error(failed);

		// How often it is asked, and what the read is handed at last: the
		// request's own failure, or null for what the read was answered
		function becomesOf(wrong: Answered, rightAt: number, asks: boolean) {
			const askings = Math.min(rightAt, 7);
			const right = rightAt <= 7;
			switch (wrong) {
				// Told only where it is asked
				case 'at another block':
					if (!asks) return { askings: 1, failure: null };
					return {
						askings,
						failure: right ? null : ELSEWHERE
					};
				case 'without its block':
					// Nothing more to learn from asking again: it goes on not saying
					return { askings: 1, failure: asks && rightAt > 1 ? UNSAID : null };
				case 'that it lacks the block':
					return { askings, failure: right ? null : LACKS };
				// No block's doing: asked again seven times a tick, an RPC that
				// limits the rate went on limiting it
				default:
					return { askings: 1, failure: rightAt > 1 ? LIMITED : null };
			}
		}

		it.each(answers)(
			'answered $wrong until asking $rightAt, for $kind (the read reverts: $reverting; it asks its block: $asks)',
			async ({ wrong, rightAt, kind, reverting, asks }) => {
				vi.useFakeTimers();
				if (!asks) configure({ chain: { id: () => 1, confirmsBlock: () => false } });
				answered =
					rightAt === Infinity
						? [wrong]
						: [...Array<Answered>(rightAt - 1).fill(wrong), 'at the block'];
				reverts = reverting;
				const becomes = becomesOf(wrong, rightAt, asks);

				const ended = make(kind).then(
					(value) => ({ value }),
					(thrown: Error) => ({ thrown })
				);
				// Six more askings, a quarter of a second apart, and no seventh
				await vi.advanceTimersByTimeAsync(10_000);
				const result = await ended;

				expect(log.length).toBe(becomes.askings);
				expect(new Set(log.map((each) => each.confirmed))).toEqual(new Set([asks]));
				const failed = becomes.failure ?? (reverting ? REVERT : null);
				// A request that failed has every read of it fail, a batch as a
				// whole; one call's failure is the call's, as the batch allows, and
				// so is the request's where nothing tells the two apart
				if (failed && kind === 'a batch of two calls' && (becomes.failure === null || !asks))
					expect(result).toEqual({
						value: [failure(thrownAs(failed)), failure(thrownAs(failed))]
					});
				else if (failed) expect(result).toEqual({ thrown: thrownAs(failed) });
				else expect('value' in result).toBe(true);
			}
		);

		it('is asked again a quarter of a second later', async () => {
			vi.useFakeTimers();
			answered = ['at another block', 'at the block'];

			void make('a plain call');
			await vi.advanceTimersByTimeAsync(249);
			expect(log.length).toBe(1);
			// And the tick its calls are gathered in, which is 1 ms of a faked clock
			await vi.advanceTimersByTimeAsync(2);

			expect(log.length).toBe(2);
		});
	});

	it('is printed as chainRouteTable.md says', async () => {
		const lines: string[] = [];
		for (const client of CLIENTS) {
			lines.push(`## A client that ${client === 'none' ? 'wagmi was not given' : client}\n`);
			for (const kind of KINDS)
				for (const named of NAMED) {
					const sending = expected(client, kind, named);
					if (sending === null) continue;
					lines.push(
						`- ${kind} that names ${named}: ${route(client, kind, named)}. ${says(sending)}`
					);
				}
			lines.push('');
		}

		await expect(
			`# How a read of the chain goes out\n\nFor every kind of read the layer makes, through every kind of client wagmi can hold for the chain, naming a block of its own or none: the route it takes (\`merged\`: through Multicall3, in the one request of the tick's reads at that block; \`alone\`: a request of its own; \`each alone\`: each call of a batch a request of its own; \`at the number\`; \`as asked\`: sent as it was asked, at the block it names), the function it goes out through, the block it names, and whether the block it was answered at is confirmed. Only a merged read is: Multicall3 is asked, in the same request, which block it was run at. Printed by \`chainRouteTable.test.ts\` from \`chainRouteModel.ts\`.\n\n${lines.join('\n')}`
		).toMatchFileSnapshot('./chainRouteTable.md');
	});
});
