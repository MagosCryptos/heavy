import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createConfig, type Config } from '@wagmi/core';
import { mainnet, sepolia } from '@wagmi/core/chains';
import {
	custom,
	decodeFunctionData,
	encodeFunctionResult,
	erc20Abi,
	multicall3Abi,
	zeroAddress,
	type Address,
	type Hex
} from 'viem';
import { chainHeadSeen } from '#lib/web3state/blockClock.js';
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
	type Client,
	type Kind,
	type Named,
	type Sent
} from './chainRouteModel.js';

/**
 * The route table on the wire: each read of the route model is made through
 * the real chain.ts, the real wagmi and the real viem, over a node the test
 * scripts, and what the node was sent must be what the model says: the
 * block each request that carried the read named, whether the head was asked
 * for, and whether the read's block was confirmed, which here means that
 * Multicall3's `getBlockNumber()` rode in every request that carried it.
 * chainRouteTable.test.ts, over mocked wagmi, could only see that a
 * confirmation was sent: a batch that named who makes its calls went out
 * alone, and was counted confirmed (2026-12-02). A chain wagmi was not given
 * can't be read here, so that client is the mocked table's alone.
 *
 * The second table is a tick of more calls than one request carries, where a
 * request may be answered at another block than the one it named: whichever
 * it is, none of what it said reaches a reader.
 */

const PIN = { number: 7n, hash: `0x${'7'.repeat(64)}` as Hex };
// Where a node that ignores the block a call names answers it: its own head
const ELSEWHERE = 8n;
// The block after the pin's
const NEXT = { number: 9n, hash: `0x${'9'.repeat(64)}` as Hex };
const MULTICALL = mainnet.contracts.multicall3.address;
const TOKEN: Address = '0x00000000000000000000000000000000000000aa';
const ALICE: Address = '0x00000000000000000000000000000000000000a1';
const BOB: Address = '0x00000000000000000000000000000000000000b0';
const hex = (value: bigint): Hex => `0x${value.toString(16)}`;

// viem's Multicall3, and the function that says which block it was run at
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

// What a request to the node carried: the calls in it, by name
interface Request {
	/** The chain of the node that was asked */
	chain: number;
	method: string;
	block: unknown;
	carries: string[];
}

let requests: Request[] = [];
// Whether the node answers a request that carries these calls at its own
// head, whatever block it names
let ignoresTheBlock: (carries: readonly string[]) => boolean = () => false;

const accounts = new Map<string, string>([
	[ALICE, 'ALICE'],
	[BOB, 'BOB']
]);
const nameOf = (account: Address) => accounts.get(account.toLowerCase()) ?? account.toLowerCase();

// One call of a contract the node holds, by name
function called(target: Address, data: Hex): string {
	if (target.toLowerCase() === MULTICALL.toLowerCase())
		return decodeFunctionData({ abi: MULTICALL_ABI, data }).functionName;
	const { args } = decodeFunctionData({ abi: erc20Abi, data });
	return `balanceOf ${nameOf(args[0] as Address)}`;
}

// What it is answered with by a node at `block`: every balance is the number
// of the block it is read at, so an answer says which block it is of
function answer(call: string, block: bigint): Hex {
	switch (call) {
		case 'getBlockNumber':
		case 'getEthBalance':
			return encodeFunctionResult({ abi: MULTICALL_ABI, functionName: call, result: block });
	}
	if (!call.startsWith('balanceOf ')) throw new Error(`${call} is not scripted`);
	return encodeFunctionResult({ abi: erc20Abi, functionName: 'balanceOf', result: block });
}

// A chain's node: its chain, its head, a balance, a count of transactions, and
// the calls of the token and of Multicall3, one by one or in an aggregate3
const nodeOf = (chain: number) => ({
	async request({ method, params }: { method: string; params?: unknown }): Promise<unknown> {
		const list = (params as unknown[] | undefined) ?? [];
		const carries: string[] = [];
		requests.push({ chain, method, block: list[1], carries });
		switch (method) {
			case 'eth_chainId':
				return hex(BigInt(chain));
			case 'eth_getBlockByNumber':
				return {
					number: hex(PIN.number),
					hash: PIN.hash,
					parentHash: `0x${'6'.repeat(64)}`,
					timestamp: hex(PIN.number * 12n),
					gasLimit: hex(30_000_000n),
					gasUsed: hex(0n),
					transactions: []
				};
			case 'eth_getBalance':
				carries.push('getEthBalance');
				return hex(5n);
			case 'eth_getTransactionCount':
				carries.push('the transactions mined');
				return hex(5n);
			case 'eth_getCode':
				carries.push('the code');
				return '0x60';
			case 'eth_call': {
				const { to, data } = list[0] as { to: Address; data: Hex };
				if (to.toLowerCase() === MULTICALL.toLowerCase()) {
					const decoded = decodeFunctionData({ abi: MULTICALL_ABI, data });
					if (decoded.functionName === 'aggregate3') {
						const calls = decoded.args[0] as readonly { target: Address; callData: Hex }[];
						carries.push(...calls.map((call) => called(call.target, call.callData)));
						const { blockHash } = list[1] as { blockHash?: Hex };
						const named = blockHash === NEXT.hash ? NEXT.number : PIN.number;
						const block = ignoresTheBlock(carries) ? ELSEWHERE : named;
						return encodeFunctionResult({
							abi: multicall3Abi,
							functionName: 'aggregate3',
							result: carries.map((call) => ({ success: true, returnData: answer(call, block) }))
						});
					}
				}
				carries.push(called(to, data));
				return answer(carries[0]!, PIN.number);
			}
		}
		throw Object.assign(new Error(`${method} is not scripted`), { code: -32601 });
	}
});

// Two chains, each with a node of its own: wagmi's config is turned to the
// first, and a read may be of the other
const transports = {
	[mainnet.id]: custom(nodeOf(mainnet.id), { retryCount: 0 }),
	[sepolia.id]: custom(nodeOf(sepolia.id), { retryCount: 0 })
};

// The real wagmi config of each client the route model names, but for none
const CONFIG: Record<Exclude<Client, 'none'>, Config> = {
	'batches through Multicall3': createConfig({ chains: [mainnet, sepolia], transports }),
	'has Multicall3 and batches nothing': createConfig({
		chains: [mainnet, sepolia],
		batch: { multicall: false },
		transports
	}),
	'has no Multicall3': createConfig({
		chains: [
			{ ...mainnet, contracts: {} },
			{ ...sepolia, contracts: {} }
		],
		transports
	})
};

const balanceOf = (account: Address) =>
	({ address: TOKEN, abi: erc20Abi, functionName: 'balanceOf', args: [account] }) as const;

// The block a read names itself, and how the node is sent it
const OWN_BLOCK: Record<Exclude<Named, 'no block'>, { asked: object; sent: unknown }> = {
	'its own number': { asked: { blockNumber: 3n }, sent: hex(3n) },
	'its own tag': { asked: { blockTag: 'pending' }, sent: 'pending' },
	'its own hash': {
		asked: { blockHash: `0x${'3'.repeat(64)}` },
		sent: { blockHash: `0x${'3'.repeat(64)}` }
	}
};

// The read, through `config`: the layer is told it, as an app tells its own.
// `block` is what the read names beside its own: a block, or a chain
function make(config: Config, kind: Kind, block: { chainId?: number }): Promise<unknown> {
	configure({ wagmi: config });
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
			return minedCount({ address: ALICE, chainId: block.chainId ?? 1 });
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

// What the node was sent for the read, in the model's words
function onTheWire(named: Named): Pick<Sent, 'names' | 'confirmed' | 'headAsked'> | string {
	const carrying = requests.filter((request) =>
		request.carries.some((call) => call !== 'getBlockNumber')
	);
	if (carrying.length === 0) return 'nothing carried the read';
	const names = new Set(
		carrying.map(({ block }) => {
			if (named !== 'no block') {
				return JSON.stringify(block) === JSON.stringify(OWN_BLOCK[named].sent)
					? 'the block it named'
					: `another block than it named: ${JSON.stringify(block)}`;
			}
			if (JSON.stringify(block) === JSON.stringify({ blockHash: PIN.hash, requireCanonical: true }))
				return "the pin's hash, and to refuse a block that left the chain";
			if (block === hex(PIN.number)) return "the pin's number";
			return `no block of the pin: ${JSON.stringify(block)}`;
		})
	);
	if (names.size !== 1) return `naming ${[...names].join(' and ')}`;
	return {
		names: [...names][0] as Sent['names'],
		// In the same request as the read, every time it was sent
		confirmed: carrying.every((request) => request.carries.includes('getBlockNumber')),
		headAsked: requests.some((request) => request.method === 'eth_getBlockByNumber')
	};
}

const says = (sent: Pick<Sent, 'names' | 'confirmed' | 'headAsked'> | string) =>
	typeof sent === 'string'
		? sent
		: [
				`naming ${sent.names}`,
				sent.confirmed ? 'the block confirmed' : 'the block not confirmed',
				sent.headAsked ? 'the head asked for' : 'no head asked for'
			].join('; ');

describe('the table of how a read of the chain goes out, on the wire', () => {
	beforeEach(() => {
		emptyCache();
		requests = [];
		ignoresTheBlock = () => false;
		// What a test reads with no config of its own goes out through this one
		configure({ wagmi: CONFIG['batches through Multicall3'] });
	});

	afterEach(() => {
		emptyCache();
		vi.useRealTimers();
	});

	const cells = (Object.keys(CONFIG) as Exclude<Client, 'none'>[]).flatMap((client) =>
		KINDS.flatMap((kind) =>
			NAMED.flatMap((named) => {
				const sent = expected(client, kind, named);
				return sent ? [{ client, kind, named, sent }] : [];
			})
		)
	);

	it('has a cell for every client wagmi can hold, kind of read and block named', () => {
		expect(CLIENTS.length - 1).toBe(Object.keys(CONFIG).length);
		expect(cells.length).toBe(81);
	});

	it.each(cells)(
		'a client that $client: $kind that names $named',
		async ({ client, kind, named, sent }) => {
			await make(CONFIG[client], kind, named === 'no block' ? {} : OWN_BLOCK[named].asked);

			expect(says(onTheWire(named))).toBe(says(sent));
		}
	);

	// viem merges a call that names a field as undefined: it counts only
	// what is defined
	it('merges a call that names who makes it as undefined, with the confirmation', async () => {
		await readContract({
			...balanceOf(ALICE),
			account: undefined
		} as never);

		const carrying = requests.filter((request) => request.carries.length > 0);
		expect(carrying.map((request) => request.carries.toSorted())).toEqual([
			['balanceOf ALICE', 'getBlockNumber']
		]);
	});

	// What rides with a route rides with every read that takes it
	it('sends the merged reads of a tick in one request, with the confirmation in it', async () => {
		const config = CONFIG['batches through Multicall3'];
		await Promise.all(
			(['a plain call', 'a batch of two calls', 'a balance'] as const).map((kind) =>
				make(config, kind, {})
			)
		);

		const carrying = requests.filter((request) => request.carries.length > 0);
		expect(carrying.map((request) => request.carries.toSorted())).toEqual([
			['balanceOf ALICE', 'balanceOf BOB', 'getBlockNumber', 'getEthBalance']
		]);
	});

	// The chain a read is of: the one it names, for a batch the one each of
	// its calls names (wagmi's shape), else the one the app reads, whichever
	// chain wagmi's config is turned to (the first, here). Until 2026-12-24 a
	// batch that went out through wagmi's `readContracts` was sent to the
	// chain the config was turned to, since wagmi drops a chain named beside
	// the calls, and a chain a call of a batch named was not read at all: the
	// mocked tests saw the chain in what wagmi was handed, and the wire had
	// one chain
	describe('the chain a read is of', () => {
		const told = settings.chain;
		const OTHER = sepolia.id;
		const BATCHES: readonly Kind[] = [
			'a batch of two calls',
			'a batch of two calls that names who makes them'
		];
		const HOW = {
			'the read names it': (config: Config, kind: Kind) => make(config, kind, { chainId: OTHER }),
			'each call of the batch names it': (config: Config, kind: Kind) => {
				configure({ wagmi: config });
				return readContracts({
					contracts: [
						{ ...balanceOf(ALICE), chainId: OTHER },
						{ ...balanceOf(BOB), chainId: OTHER }
					],
					...(kind === 'a batch of two calls' ? {} : { account: BOB })
				} as never);
			},
			'the read names none, and the app reads it': (config: Config, kind: Kind) => {
				configure({ chain: { id: () => OTHER } });
				return make(config, kind, {});
			}
		};
		type How = keyof typeof HOW;
		const applies = (how: How, kind: Kind) => {
			if (how === 'each call of the batch names it') return BATCHES.includes(kind);
			// The count is asked of the chain its caller names, always
			if (how === 'the read names none, and the app reads it')
				return kind !== 'a count of an account’s mined transactions';
			return true;
		};
		const chainCells = (Object.keys(CONFIG) as Exclude<Client, 'none'>[]).flatMap((client) =>
			KINDS.flatMap((kind) =>
				(Object.keys(HOW) as How[]).flatMap((how) =>
					applies(how, kind) ? [{ client, kind, how }] : []
				)
			)
		);

		afterEach(() => {
			configure({ chain: told });
		});

		it('has a cell for every client, kind of read and way a chain is named', () => {
			expect(chainCells.length).toBe(3 * (KINDS.length + BATCHES.length + KINDS.length - 1));
			expect(chainCells.length).toBe(51);
		});

		it.each(chainCells)(
			'a client that $client: $kind of another chain, where $how',
			async ({ client, kind, how }) => {
				await HOW[how](CONFIG[client], kind);

				// The head and the read, and nothing of either to the chain the config is turned to
				expect({
					chains: [...new Set(requests.map((request) => request.chain))],
					carried: requests.some((request) => request.carries.length > 0)
				}).toEqual({ chains: [OTHER], carried: true });
			}
		);

		it.each(Object.keys(CONFIG) as Exclude<Client, 'none'>[])(
			'a client that %s: a batch of two chains asks each chain for its own calls, at its own head',
			async (client) => {
				configure({ wagmi: CONFIG[client] });

				const outcomes = await readContracts({
					contracts: [
						{ ...balanceOf(ALICE), chainId: OTHER },
						balanceOf(BOB),
						{ ...balanceOf(BOB), chainId: OTHER }
					]
				});

				expect(outcomes.map((each) => each.status)).toEqual(['success', 'success', 'success']);
				const asked = (chain: number) =>
					requests
						.filter((request) => request.chain === chain)
						.flatMap((request) => request.carries.filter((call) => call !== 'getBlockNumber'))
						.toSorted();
				expect({ [mainnet.id]: asked(mainnet.id), [OTHER]: asked(OTHER) }).toEqual({
					[mainnet.id]: ['balanceOf BOB'],
					[OTHER]: ['balanceOf ALICE', 'balanceOf BOB']
				});
				for (const chain of [mainnet.id, OTHER])
					expect(
						requests.filter((r) => r.chain === chain && r.method === 'eth_getBlockByNumber').length
					).toBe(1);
			}
		);
	});

	// Until 2026-12-21 the layer left it to viem to put a tick's calls in one
	// request, which puts what is over 1,024 bytes of calldata in another: 29
	// calls of one argument, which the account and the vote page pass at each
	// block. The confirmation rode in the first, and what the others said was
	// believed whatever block they were answered at
	describe('a tick of many calls', () => {
		const holder = (index: number): Address =>
			`0x${(0xa0000 + index).toString(16).padStart(40, '0')}`;
		type Ended = { values: readonly bigint[] } | { thrown: Error };
		const ended = (read: Promise<readonly bigint[]>): Promise<Ended> =>
			read.then(
				(values) => ({ values }),
				(thrown: Error) => ({ thrown })
			);
		const batchOf = async (holders: readonly Address[]) => {
			const outcomes = await readContracts({ contracts: holders.map(balanceOf) });
			return outcomes.map((each) => {
				if (each.status === 'failure') throw each.error;
				return each.result;
			});
		};
		// The readers of a tick, each with the accounts it reads
		const SHAPES = {
			'read one by one': (holders: readonly Address[]) =>
				holders.map((each) => ({
					reads: [each],
					ends: ended(readContract(balanceOf(each)).then((value) => [value]))
				})),
			'read as one batch': (holders: readonly Address[]) => [
				{ reads: holders, ends: ended(batchOf(holders)) }
			],
			'read in batches of 40': (holders: readonly Address[]) =>
				holders
					.map((_, index) => holders.slice(index * 40, index * 40 + 40))
					.filter((part) => part.length > 0)
					.map((reads) => ({ reads, ends: ended(batchOf(reads)) }))
		};

		const ticks = (Object.keys(SHAPES) as (keyof typeof SHAPES)[]).flatMap((shape) =>
			[2, 28, 29, 100, 101, 250].flatMap((count) => [
				{ shape, count, whose: 'no', times: 0 },
				// Whichever request carries the balance of this account
				...(['the first', 'the last'] as const).flatMap((whose) =>
					[1, Infinity].map((times) => ({ shape, count, whose, times }))
				)
			])
		);

		it.each(ticks)(
			'$count $shape, the request with $whose account answered at another block $times times',
			async ({ shape, count, whose, times }) => {
				vi.useFakeTimers();
				const holders = Array.from({ length: count }, (_, index) => holder(index));
				const missed = `balanceOf ${whose === 'the first' ? holders[0]! : holders.at(-1)!}`;
				let left = times;
				ignoresTheBlock = (carries) => carries.includes(missed) && left-- > 0;

				const readers = SHAPES[shape](holders);
				await vi.advanceTimersByTimeAsync(10_000);

				// Each request says which block it was answered at
				const carrying = requests.filter((request) => request.carries.length > 0);
				expect(carrying.filter((each) => !each.carries.includes('getBlockNumber'))).toEqual([]);
				// What shared a request with the account, each time it was asked
				const shared = carrying.filter((each) => each.carries.includes(missed));
				for (const { reads, ends } of readers) {
					const end = await ends;
					const lost =
						times === Infinity &&
						reads.some((each) => shared.at(-1)!.carries.includes(`balanceOf ${each}`));
					// Never an answer of another block: the reader's own, or a failure
					if (lost)
						expect('thrown' in end && end.thrown).toEqual(
							new Web3ReadError(
								'answeredAtAnotherBlock',
								'The node answered at block 8, where it was asked at block 7'
							)
						);
					else expect(end).toEqual({ values: reads.map(() => PIN.number) });
				}
			}
		);

		it('goes out in more than one request when it is large, and never in one for each call', async () => {
			const holders = Array.from({ length: 1_000 }, (_, index) => holder(index));

			await batchOf(holders);

			const carrying = requests.filter((request) => request.carries.length > 0);
			expect(carrying.length).toBeGreaterThan(1);
			expect(carrying.length).toBeLessThanOrEqual(20);
			// Each call once
			const calls = carrying
				.flatMap((each) => each.carries)
				.filter((each) => each !== 'getBlockNumber');
			expect(calls.toSorted()).toEqual(holders.map((each) => `balanceOf ${each}`).toSorted());
		});

		it('is one request for reads that begin some promises apart, as the values of a page do', async () => {
			chainHeadSeen({ chainId: mainnet.id, ...PIN });
			const later = async () => {
				for (let promises = 0; promises < 20; promises++) await null;
				return readContract(balanceOf(BOB));
			};

			await Promise.all([readContract(balanceOf(ALICE)), later()]);

			const carrying = requests.filter((request) => request.carries.length > 0);
			expect(carrying.map((each) => each.carries.toSorted())).toEqual([
				['balanceOf ALICE', 'balanceOf BOB', 'getBlockNumber']
			]);
		});

		it('is read at the block that was the head as each call was made', async () => {
			chainHeadSeen({ chainId: mainnet.id, ...PIN });
			const before = readContract(balanceOf(ALICE));
			chainHeadSeen({ chainId: mainnet.id, ...NEXT });
			const after = readContract(balanceOf(ALICE));

			expect(await Promise.all([before, after])).toEqual([PIN.number, NEXT.number]);
		});

		// The layer reads through the one config it was told. Told another
		// within a tick, the two reads go out through two clients
		it('is judged by the node that answered it, where the layer is told another config within a tick', async () => {
			vi.useFakeTimers();
			const other = createConfig({
				chains: [mainnet],
				transports: { [mainnet.id]: custom(nodeOf(mainnet.id), { retryCount: 0 }) }
			});
			ignoresTheBlock = (carries) => carries.includes('balanceOf BOB');

			const right = ended(readContract(balanceOf(ALICE)).then((value) => [value]));
			configure({ wagmi: other });
			const wrong = ended(readContract(balanceOf(BOB)).then((value) => [value]));
			await vi.advanceTimersByTimeAsync(10_000);

			expect(await right).toEqual({ values: [PIN.number] });
			expect(await wrong).toEqual({
				thrown: new Web3ReadError(
					'answeredAtAnotherBlock',
					'The node answered at block 8, where it was asked at block 7'
				)
			});
		});
	});
});
