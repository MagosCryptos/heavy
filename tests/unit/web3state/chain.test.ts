import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Config } from '@wagmi/core';
import { erc20Abi, parseAbi } from 'viem';

// A block's hash is its number again, behind the branch it is of: a test
// that has the chain reorganised makes another block of the same number
const { sent, blockAt, clientOn } = vi.hoisted(() => {
	const blockAt = (number: bigint, branch = 0) => ({
		number,
		hash: `0x${branch.toString(16)}${number.toString(16).padStart(63, '0')}` as `0x${string}`
	});
	// The client the config holds for a chain, one object for each: it names
	// a Multicall3 and batches nothing, so a call, a batch, a balance and a
	// code each go out as themselves, unless a test gives another client
	const clients = new Map<number, { chain: { id: number; contracts: object } }>();
	const clientOn = (chainId: number) => {
		if (!clients.has(chainId))
			clients.set(chainId, {
				chain: {
					id: chainId,
					contracts: { multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } }
				}
			});
		return clients.get(chainId)!;
	};
	return {
		blockAt,
		clientOn,
		sent: {
			getBlock: vi.fn(async (..._asked: unknown[]) => blockAt(1n)),
			getClient: vi.fn(({ chainId }: { chainId: number }): unknown => clientOn(chainId)),
			readContract: vi.fn(),
			// A batch sent as itself: viem's `multicall`, as the layer hands it one
			readContracts: vi.fn(),
			getBalance: vi.fn(),
			getCode: vi.fn(),
			simulateContract: vi.fn(),
			// A merged request: viem's `multicall` too, of a tick's calls
			multicall: vi.fn()
		}
	};
});

// Every read goes out through one of viem's actions, on the chain's client
vi.mock('viem/actions', () => ({
	getBlock: sent.getBlock,
	readContract: sent.readContract,
	// The layer sends a batch and a merged request through the one function:
	// a merged request is the one it has viem leave unsplit (`batchSize: 0`)
	multicall: (client: unknown, request: { batchSize?: number }) =>
		request.batchSize === 0 ? sent.multicall(client, request) : sent.readContracts(client, request),
	getBalance: sent.getBalance,
	getCode: sent.getCode,
	simulateContract: sent.simulateContract
}));

import {
	getBalance,
	getCode,
	readContract,
	readContracts,
	simulateRead
} from '#lib/web3state/chain.js';
import { chainHeadSeen } from '#lib/web3state/blockClock.js';
import { chainMoved } from '#lib/web3state/calls.js';
import { config as settings, configure, blockTimeOf } from '#lib/web3state/config.js';
import { invalidate } from '#lib/web3state/invalidation.js';
import { noteMinedBlock } from '#lib/web3state/mining.js';
import { headAt } from '../../mocks/blocks.js';

// The config the layer is told: every request goes out through the client it
// holds for the chain asked
const config = { chains: [], getClient: sent.getClient } as unknown as Config;
/** The chain a mocked action was asked of: its client's */
const chainOf = (client: unknown) => (client as { chain: { id: number } }).chain.id;
configure({ wagmi: config });
const TOKEN = '0x00000000000000000000000000000000000000aa';
const ALICE = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';
const BOB = '0x00000000000000000000000000000000000000b0';

const balanceOf = (account: `0x${string}`) =>
	({ address: TOKEN, abi: erc20Abi, functionName: 'balanceOf', args: [account] }) as const;
const totalSupply = { address: TOKEN, abi: erc20Abi, functionName: 'totalSupply' } as const;

describe('the reads of the chain, answered by the call', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('sends a call once, however many readers make it', async () => {
		sent.readContract.mockResolvedValue(5n);

		const first = await readContract(balanceOf(ALICE));
		const second = await readContract(balanceOf(ALICE.toLowerCase() as `0x${string}`));

		expect([first, second]).toEqual([5n, 5n]);
		expect(sent.readContract).toHaveBeenCalledTimes(1);
		expect(sent.readContract).toHaveBeenCalledWith(clientOn(1), {
			...balanceOf(ALICE),
			blockHash: blockAt(1n).hash,
			requireCanonical: true
		});
	});

	it('answers a call of a batch with what the single call read, and sends the rest', async () => {
		sent.readContract.mockResolvedValue(5n);
		await readContract(balanceOf(ALICE));
		sent.readContracts.mockResolvedValue([
			{ status: 'success', result: 7n },
			{ status: 'success', result: 100n }
		]);

		const results = await readContracts({
			contracts: [balanceOf(BOB), balanceOf(ALICE), totalSupply]
		});

		expect(sent.readContracts).toHaveBeenCalledTimes(1);
		// As the reader wrote them: the chain is the client's, and no parameter of viem's
		expect(sent.readContracts.mock.calls[0]![1].contracts).toEqual([balanceOf(BOB), totalSupply]);
		expect(results).toEqual([
			{ status: 'success', result: 7n },
			{ status: 'success', result: 5n },
			{ status: 'success', result: 100n }
		]);
	});

	it('answers a single call with what a batch read', async () => {
		sent.readContracts.mockResolvedValue([{ status: 'success', result: 7n }]);
		await readContracts({ contracts: [balanceOf(BOB)] });

		expect(await readContract(balanceOf(BOB))).toBe(7n);
		expect(sent.readContract).not.toHaveBeenCalled();
	});

	it('sends nothing for a batch that is all answered', async () => {
		sent.readContracts.mockResolvedValue([{ status: 'success', result: 7n }]);
		await readContracts({ contracts: [balanceOf(BOB)] });

		const again = await readContracts({ contracts: [balanceOf(BOB)] });

		expect(again).toEqual([{ status: 'success', result: 7n }]);
		expect(sent.readContracts).toHaveBeenCalledTimes(1);
	});

	// A reader of a list reads nothing for an empty one, with no guard of its own
	it('sends nothing for a batch of no calls', async () => {
		expect(await readContracts({ contracts: [] })).toEqual([]);
		expect(sent.readContracts).not.toHaveBeenCalled();
	});

	// Each call's own outcome is asked for, whatever the reader allows
	it('hands back the values alone to a reader that allows no failure', async () => {
		sent.readContracts.mockResolvedValue([
			{ status: 'success', result: 7n },
			{ status: 'success', result: 100n }
		]);

		const results = await readContracts({
			allowFailure: false,
			contracts: [balanceOf(BOB), totalSupply]
		});

		expect(results).toEqual([7n, 100n]);
		expect(sent.readContracts.mock.calls[0]![1].allowFailure).toBe(true);
	});

	it('hands back one call’s failure in its place, and sends that call again', async () => {
		const reverted = new Error('reverted');
		sent.readContracts.mockResolvedValueOnce([
			{ status: 'success', result: 7n },
			{ status: 'failure', error: reverted }
		]);

		const results = await readContracts({ contracts: [balanceOf(BOB), totalSupply] });

		expect(results).toEqual([
			{ status: 'success', result: 7n },
			{ status: 'failure', error: reverted }
		]);
		sent.readContracts.mockResolvedValueOnce([{ status: 'success', result: 100n }]);
		expect(await readContracts({ contracts: [balanceOf(BOB), totalSupply] })).toEqual([
			{ status: 'success', result: 7n },
			{ status: 'success', result: 100n }
		]);
		expect(sent.readContracts.mock.calls[1]![1].contracts).toEqual([totalSupply]);
	});

	// Where no node, contract or library says why a read brought nothing, the
	// layer does, with an error of its own that is told by its reason
	describe('a failure the layer finds itself', () => {
		it('says a head that is no block yet', async () => {
			chainMoved();
			sent.getBlock.mockResolvedValueOnce({ number: null, hash: null } as never);

			await expect(readContract(balanceOf(BOB))).rejects.toMatchObject({
				name: 'Web3ReadError',
				reason: 'headNotABlock'
			});
			expect(sent.readContract).not.toHaveBeenCalled();
		});

		it('says a call its batch handed back no answer for', async () => {
			chainMoved();
			sent.readContracts.mockResolvedValueOnce([{ status: 'success', result: 7n }]);

			const [held, supply] = await readContracts({ contracts: [balanceOf(BOB), totalSupply] });

			expect(held).toEqual({ status: 'success', result: 7n });
			expect(supply).toMatchObject({
				status: 'failure',
				error: { name: 'Web3ReadError', reason: 'unanswered' }
			});
		});

		it('says a batch that failed with nothing said', async () => {
			chainMoved();
			sent.readContracts.mockRejectedValueOnce(undefined);

			await expect(
				readContracts({ allowFailure: false, contracts: [balanceOf(BOB)] })
			).rejects.toMatchObject({ name: 'Web3ReadError', reason: 'unanswered' });
		});
	});

	// A batch that could not be sent is no call's own failure
	it('throws what a batch that could not be sent threw', async () => {
		const down = new Error('rpc down');
		sent.readContracts.mockRejectedValueOnce(down);

		await expect(readContracts({ contracts: [balanceOf(BOB), totalSupply] })).rejects.toBe(down);
	});

	it('throws the failure of the first call that failed, to a reader that allows none', async () => {
		const reverted = new Error('totalSupply reverted');
		sent.readContracts.mockResolvedValueOnce([
			{ status: 'success', result: 7n },
			{ status: 'failure', error: reverted }
		]);

		await expect(
			readContracts({ allowFailure: false, contracts: [balanceOf(BOB), totalSupply] })
		).rejects.toBe(reverted);
	});

	it('throws what a batch that could not be sent threw, to a reader that allows no failure', async () => {
		const down = new Error('rpc down');
		sent.readContracts.mockRejectedValueOnce(down);

		await expect(readContracts({ allowFailure: false, contracts: [balanceOf(BOB)] })).rejects.toBe(
			down
		);
	});

	// One call's revert is that call's, and nobody else's who joined the batch
	it("does not fail another reader's call with the revert of a call beside it", async () => {
		const reverted = new Error('totalSupply reverted');
		sent.readContracts.mockResolvedValueOnce([
			{ status: 'success', result: 7n },
			{ status: 'failure', error: reverted }
		]);

		const strict = readContracts({
			allowFailure: false,
			contracts: [balanceOf(BOB), totalSupply]
		});
		// Asked in the same block, it joins the batch's request
		const alone = readContract(balanceOf(BOB));

		await expect(strict).rejects.toBe(reverted);
		await expect(alone).resolves.toBe(7n);
		expect(sent.readContract).not.toHaveBeenCalled();
	});

	it('reads a call at another block, or as another sender, apart', async () => {
		sent.readContract.mockResolvedValue(5n);

		await readContract(balanceOf(ALICE));
		await readContract({ ...balanceOf(ALICE), blockNumber: 100n });
		await readContract({ ...balanceOf(ALICE), account: BOB });

		expect(sent.readContract).toHaveBeenCalledTimes(3);
	});

	// A price feed's fetchPrice is no view: it is read by simulating it
	it('makes a read that is a simulation once, for whoever it is made as', async () => {
		const answer = { result: [5n, false], request: {} };
		sent.simulateContract.mockResolvedValue(answer);
		const fetchPrice = {
			address: TOKEN,
			abi: [
				{
					type: 'function',
					name: 'fetchPrice',
					stateMutability: 'nonpayable',
					inputs: [],
					outputs: []
				}
			],
			functionName: 'fetchPrice',
			account: BOB
		} as const;

		const first = await simulateRead(fetchPrice);
		const second = await simulateRead(fetchPrice);
		await simulateRead({ ...fetchPrice, account: ALICE });

		expect([first, second]).toEqual([answer, answer]);
		expect(sent.simulateContract).toHaveBeenCalledTimes(2);
		expect(sent.simulateContract).toHaveBeenCalledWith(clientOn(1), {
			...fetchPrice,
			blockHash: blockAt(1n).hash,
			requireCanonical: true
		});
	});

	it('makes one that sends another value apart', async () => {
		sent.simulateContract.mockImplementation(async (_config, { value }) => ({ result: value }));
		const quote = (value: bigint) =>
			simulateRead({
				address: TOKEN,
				abi: [
					{ type: 'function', name: 'quote', stateMutability: 'payable', inputs: [], outputs: [] }
				],
				functionName: 'quote',
				value
			});

		expect([(await quote(1n)).result, (await quote(2n)).result]).toEqual([1n, 2n]);
	});

	// The same call, as the same sender, read as a view is another request
	it('keeps a simulation apart from a read of the same call', async () => {
		const asBob = { ...balanceOf(ALICE), account: BOB } as const;
		sent.readContract.mockResolvedValue(5n);
		sent.simulateContract.mockResolvedValue({ result: 6n, request: {} });

		await readContract(asBob);
		const simulated = await simulateRead(asBob as never);

		expect(simulated).toEqual({ result: 6n, request: {} });
		expect(sent.simulateContract).toHaveBeenCalledTimes(1);
	});

	// No read takes a config: the layer reaches the chain through the one it
	// was told (`configure({ wagmi })`), and says so where it was told none
	// What a call is (`callKey`): everything it names, and of its ABI the
	// function as declared
	describe('a call is everything it names', () => {
		const transfer = {
			address: TOKEN,
			abi: erc20Abi,
			functionName: 'transfer',
			args: [ALICE, 1n],
			account: BOB
		} as const;
		const get = (signature: string) =>
			({ address: TOKEN, abi: parseAbi([signature]), functionName: 'get' }) as const;

		// What viem and wagmi take beside the contract's own, and one field
		// neither has: the layer goes by none of their names
		const NAMED: Record<string, object> = {
			'a state override': { stateOverride: [{ address: TOKEN, balance: 1n }] },
			'a block override': { blockOverrides: { time: 99n } },
			'the code of a contract not deployed': { code: '0x6001' },
			'a factory that deploys it': { factory: BOB, factoryData: '0x01' },
			'a field the layer has never heard of': { somethingNew: 1 }
		};
		const OTHER: Record<string, object> = {
			'a state override': { stateOverride: [{ address: TOKEN, balance: 2n }] },
			'a block override': { blockOverrides: { time: 100n } },
			'the code of a contract not deployed': { code: '0x6002' },
			'a factory that deploys it': { factory: BOB, factoryData: '0x02' },
			'a field the layer has never heard of': { somethingNew: 2 }
		};
		const SIMULATED: Record<string, [object, object]> = {
			'a data suffix': [{ dataSuffix: '0xdead' }, { dataSuffix: '0xbeef' }],
			'a gas limit': [{ gas: 21_000n }, { gas: 22_000n }]
		};

		it.each(Object.keys(NAMED))(
			'reads a call that names %s apart from one that names none, or another',
			async (name) => {
				const reads = [{}, NAMED[name]!, OTHER[name]!, NAMED[name]!];
				let answer = 0n;
				sent.readContract.mockImplementation(async () => ++answer);
				sent.readContracts.mockImplementation(async () => [
					{ status: 'success', result: ++answer }
				]);
				sent.simulateContract.mockImplementation(async () => ({ result: ++answer }));

				const single = [];
				for (const named of reads)
					single.push(await readContract({ ...balanceOf(ALICE), ...named }));
				const batch = [];
				for (const named of reads)
					batch.push((await readContracts({ contracts: [totalSupply], ...named }))[0]!.result);
				const simulated: unknown[] = [];
				for (const named of reads)
					simulated.push((await simulateRead({ ...transfer, ...named } as never)).result);

				// The same again is answered by what the first read
				expect({ single, batch, simulated }).toEqual({
					single: [1n, 2n, 3n, 2n],
					batch: [4n, 5n, 6n, 5n],
					simulated: [7n, 8n, 9n, 8n]
				});
			}
		);

		it.each(Object.keys(SIMULATED))(
			'makes a simulation that names %s apart from one that names none, or another',
			async (name) => {
				let answer = 0n;
				sent.simulateContract.mockImplementation(async () => ({ result: ++answer }));
				const [one, other] = SIMULATED[name]!;

				const results: unknown[] = [];
				for (const named of [{}, one, other, one])
					results.push((await simulateRead({ ...transfer, ...named } as never)).result);

				expect(results).toEqual([1n, 2n, 3n, 2n]);
			}
		);

		// viem's simulation is made as nobody where no account is named, and
		// the layer was told who signs: until the layer read through viem alone
		// wagmi asked its connector as it sent, which no key could say, so such
		// a simulation was sent for each who asked
		it('makes a simulation that names no account as whoever signs, once for whoever asks as them', async () => {
			let answer = 0n;
			sent.simulateContract.mockImplementation(async () => ({ result: ++answer }));
			const { account: _nobody, ...unnamed } = transfer;
			const signs = (account: `0x${string}` | null) =>
				configure({
					signer: { account: () => account, chainId: () => 1, onChange: () => () => {} }
				});

			const results: unknown[] = [];
			try {
				for (const account of [ALICE, ALICE, BOB, null, null] as const) {
					signs(account);
					results.push((await simulateRead(unnamed as never)).result);
				}
			} finally {
				configure({ signer: null });
			}

			expect(results).toEqual([1n, 1n, 2n, 3n, 3n]);
			expect(sent.simulateContract.mock.calls.map(([, call]) => call.account)).toEqual([
				ALICE,
				BOB,
				undefined
			]);
			// At the block the reads are made at, all the same
			expect(sent.simulateContract.mock.calls.map(([, call]) => call.blockHash)).toEqual(
				Array(3).fill(blockAt(1n).hash)
			);
		});

		// The ABI says which function a name and arguments are, and how its
		// answer is read
		it('reads a function apart from another of its name that takes the same arguments as other types', async () => {
			sent.readContract.mockResolvedValueOnce(5n).mockResolvedValueOnce(ALICE);
			const asUint = get('function get(uint256) view returns (uint256)');
			const asInt = get('function get(int256) view returns (address)');

			expect([
				await readContract({ ...asUint, args: [1n] }),
				await readContract({ ...asInt, args: [1n] })
			]).toEqual([5n, ALICE]);
		});

		it('reads the overload the arguments are for, where one ABI declares both', async () => {
			let answer = 0n;
			sent.readContract.mockImplementation(async () => ++answer);
			const abi = parseAbi([
				'function get(uint256) view returns (uint256)',
				'function get(uint256, uint256) view returns (uint256)',
				'function get(address) view returns (uint256)'
			]);
			const read = (args: readonly unknown[]) =>
				readContract({ address: TOKEN, abi, functionName: 'get', args } as never);

			expect([
				await read([1n]),
				await read([1n, 2n]),
				await read([ALICE]),
				await read([1n])
			]).toEqual([1n, 2n, 3n, 1n]);
		});

		it('reads a function apart from the same one declared with another answer', async () => {
			let answer = 0n;
			sent.readContract.mockImplementation(async () => ++answer);
			const declarations = [
				'function get() view returns (uint256)',
				'function get() view returns (uint256, uint256)',
				'function get() view returns ((uint256 held, uint256 owed))',
				'function get() view returns ((uint256 owed, uint256 held))',
				'function get() view returns ((uint256 held, uint256 owed)[])'
			];

			const answers: unknown[] = [];
			for (const declaration of declarations) answers.push(await readContract(get(declaration)));

			expect(answers).toEqual([1n, 2n, 3n, 4n, 5n]);
		});

		it('is one call for two ABIs that declare one function, whatever they call what it takes', async () => {
			sent.readContract.mockResolvedValue(5n);
			const theirs = parseAbi(['function balanceOf(address holder) view returns (uint256 held)']);

			await readContract(balanceOf(ALICE));
			await readContract({ ...balanceOf(ALICE), abi: theirs });

			expect(sent.readContract).toHaveBeenCalledTimes(1);
		});

		it('sends a call whose arguments fit no one overload, for viem to say so', async () => {
			sent.readContract.mockRejectedValue(
				new Error('Found ambiguous types in overloaded ABI items')
			);
			const abi = parseAbi([
				'function get(address) view returns (uint256)',
				'function get(bytes20) view returns (uint256)'
			]);

			await expect(
				readContract({ address: TOKEN, abi, functionName: 'get', args: [ALICE] } as never)
			).rejects.toThrow('ambiguous');
		});

		// As in wagmi's batch: each call may name its chain
		it('reads each call of a batch on the chain it names, at that chain’s head', async () => {
			const SEPOLIA = 11155111;
			// Each chain's head is a block of its own
			sent.getBlock.mockImplementation(async (client) => blockAt(chainOf(client) === 1 ? 1n : 2n));
			sent.readContracts.mockImplementation(async (client, batch) =>
				batch.contracts.map(() => ({
					status: 'success',
					result: [chainOf(client), batch.blockHash]
				}))
			);

			const answers = await readContracts({
				allowFailure: false,
				contracts: [
					{ ...balanceOf(ALICE), chainId: SEPOLIA },
					{ ...balanceOf(ALICE), chainId: 1 },
					{ ...balanceOf(BOB), chainId: SEPOLIA },
					balanceOf(ALICE)
				]
			});

			expect(answers).toEqual([
				[SEPOLIA, blockAt(2n).hash],
				[1, blockAt(1n).hash],
				[SEPOLIA, blockAt(2n).hash],
				[1, blockAt(1n).hash]
			]);
			// A request for each chain, and the call asked twice sent once
			expect(
				sent.readContracts.mock.calls.map(([, batch]) => batch.contracts.length).toSorted()
			).toEqual([1, 2]);
			sent.getBlock.mockImplementation(async () => blockAt(1n));
		});

		it('fails the calls of the chain whose request failed, and no other chain’s', async () => {
			const down = new Error('RPC down');
			sent.readContracts.mockImplementation(async (client) => {
				if (chainOf(client) !== 1) throw down;
				return [{ status: 'success', result: 5n }];
			});
			const contracts = [balanceOf(ALICE), { ...balanceOf(ALICE), chainId: 11155111 }];

			// A request that failed is thrown
			await expect(readContracts({ contracts })).rejects.toBe(down);
			// And what the other chain answered is held
			expect(await readContract(balanceOf(ALICE))).toBe(5n);
			expect(sent.readContract).not.toHaveBeenCalled();
		});
	});

	it('sends every read through the client of the config the layer was told, and refuses each before it is told one', async () => {
		sent.readContract.mockResolvedValue(5n);
		sent.readContracts.mockResolvedValue([{ status: 'success', result: 7n }]);
		sent.getBalance.mockResolvedValue(9n);
		sent.getCode.mockResolvedValue('0x60');
		sent.simulateContract.mockResolvedValue({ result: 6n, request: {} });
		const reads = [
			async () => readContract(balanceOf(ALICE)),
			async () => readContracts({ contracts: [balanceOf(BOB)] }),
			async () => getBalance({ address: ALICE }),
			async () => getCode({ address: TOKEN }),
			async () => simulateRead(balanceOf(ALICE) as never)
		];
		const through = [
			sent.getBlock,
			sent.readContract,
			sent.readContracts,
			sent.getBalance,
			sent.getCode,
			sent.simulateContract
		];

		configure({ wagmi: null });
		try {
			for (const read of reads) await expect(read()).rejects.toThrow('configure({ wagmi })');
			for (const each of through) expect(each).not.toHaveBeenCalled();
		} finally {
			configure({ wagmi: config });
		}

		await Promise.all(reads.map((read) => read()));
		for (const each of through) {
			// That very client: the one the config holds for the chain
			expect(each).toHaveBeenCalledTimes(1);
			expect((each.mock.calls as unknown[][])[0]![0]).toBe(clientOn(1));
		}
	});

	it('reads an account’s ETH once', async () => {
		sent.getBalance.mockResolvedValue(3n);

		const first = await getBalance({ address: ALICE });
		const second = await getBalance({ address: ALICE.toLowerCase() as `0x${string}` });
		await getBalance({ address: BOB });

		expect([first, second]).toEqual([3n, 3n]);
		expect(sent.getBalance).toHaveBeenCalledTimes(2);
	});

	// The stake recipe asks whether the account's proxy is deployed, and every
	// write whether its sender has code: at `latest`, apart from the reads
	// made beside them, until 2026-12-24
	it('reads the code at an address once a block, at the block the reads are made at', async () => {
		sent.getCode.mockImplementation(async (_client, { address }) =>
			address === TOKEN ? '0x60' : undefined
		);

		const first = await getCode({ address: TOKEN });
		const second = await getCode({ address: TOKEN.toUpperCase().replace('0X', '0x') as never });
		const none = await getCode({ address: BOB });

		expect([first, second, none]).toEqual(['0x60', '0x60', undefined]);
		expect(sent.getCode).toHaveBeenCalledTimes(2);
		expect(sent.getCode.mock.calls.map(([, asked]) => asked.blockHash)).toEqual(
			Array(2).fill(blockAt(1n).hash)
		);
	});

	// wagmi's config throws for a chain it was not given, as the layer looks
	// the client up. A read hands back a promise: one written `.catch(…)`
	// after must be handed the failure, where a throw goes past it
	describe('of a chain the config was not given', () => {
		const NOT_GIVEN = 999;
		class NotConfigured extends Error {}

		beforeEach(() => {
			sent.getClient.mockImplementation(({ chainId }) => {
				if (chainId === NOT_GIVEN) throw new NotConfigured();
				return clientOn(chainId);
			});
		});

		afterEach(() => {
			sent.getClient.mockImplementation(({ chainId }) => clientOn(chainId));
		});

		it.each([
			['a call', () => readContract({ ...balanceOf(ALICE), chainId: NOT_GIVEN } as never)],
			[
				'a batch',
				() => readContracts({ contracts: [balanceOf(ALICE)], chainId: NOT_GIVEN } as never)
			],
			['a balance', () => getBalance({ address: ALICE, chainId: NOT_GIVEN })],
			['the code at an address', () => getCode({ address: TOKEN, chainId: NOT_GIVEN })],
			[
				'a simulation',
				() => simulateRead({ ...balanceOf(ALICE), account: ALICE, chainId: NOT_GIVEN } as never)
			]
		])(
			'fails %s with the config’s own error, and throws nothing at whoever made it',
			async (_, make) => {
				let made: Promise<unknown> | undefined;

				expect(() => (made = make())).not.toThrow();

				await expect(made).rejects.toBeInstanceOf(NotConfigured);
				expect(sent.getBlock).not.toHaveBeenCalled();
			}
		);
	});

	describe('on the chain the app reads', () => {
		const told = settings.chain;
		const SEPOLIA = 11155111;

		afterEach(() => {
			configure({ chain: told });
		});

		// What wagmi's config is turned to is not asked: the layer asks it for the client of the chain
		it('sends each kind of read on the chain the app reads, and one that names a chain on that one', async () => {
			configure({ chain: { id: () => SEPOLIA } });
			sent.readContract.mockResolvedValue(5n);
			sent.readContracts.mockResolvedValue([{ status: 'success', result: 7n }]);
			sent.getBalance.mockResolvedValue(9n);

			await readContract(balanceOf(ALICE));
			await readContract({ ...balanceOf(BOB), chainId: 1 } as never);
			await readContracts({ contracts: [totalSupply] });
			await getBalance({ address: ALICE });

			expect(sent.readContract.mock.calls.map(([client]) => chainOf(client))).toEqual([SEPOLIA, 1]);
			expect(chainOf(sent.readContracts.mock.calls[0]![0])).toBe(SEPOLIA);
			expect(chainOf(sent.getBalance.mock.calls[0]![0])).toBe(SEPOLIA);
			// The chain said the client, and is no parameter of viem's
			expect(sent.readContract.mock.calls[1]![1]).not.toHaveProperty('chainId');
		});

		it('asks another chain the same call, within the block, and is answered by what that chain held on the turn back', async () => {
			let chain = 1;
			configure({ chain: { id: () => chain } });
			sent.readContract.mockImplementation(async (client) => (chainOf(client) === 1 ? 5n : 6n));
			sent.readContracts.mockImplementation(async (client) => [
				{ status: 'success', result: chainOf(client) === 1 ? 100n : 200n }
			]);
			sent.getBalance.mockImplementation(async (client) => (chainOf(client) === 1 ? 1n : 2n));
			const read = async () => [
				await readContract(balanceOf(ALICE)),
				(await readContracts({ contracts: [totalSupply], allowFailure: false }))[0],
				await getBalance({ address: ALICE })
			];

			expect(await read()).toEqual([5n, 100n, 1n]);
			chain = SEPOLIA;
			expect(await read()).toEqual([6n, 200n, 2n]);
			chain = 1;
			expect(await read()).toEqual([5n, 100n, 1n]);

			expect(sent.readContract).toHaveBeenCalledTimes(2);
			expect(sent.readContracts).toHaveBeenCalledTimes(2);
			expect(sent.getBalance).toHaveBeenCalledTimes(2);
		});

		// One that names no block is made at its chain's own head, which tells
		// the two apart by itself
		it('asks another chain the same call at the same block number', async () => {
			sent.readContract.mockImplementation(async (client) => (chainOf(client) === 1 ? 5n : 6n));
			sent.getBalance.mockImplementation(async (client) => (chainOf(client) === 1 ? 1n : 2n));
			sent.getCode.mockImplementation(async (client) => (chainOf(client) === 1 ? '0x60' : '0x61'));
			const read = async (chainId: number) => {
				const at = { chainId, blockNumber: 100n } as never;
				return [
					await readContract(Object.assign({ ...balanceOf(ALICE) }, at)),
					await getBalance(Object.assign({ address: ALICE } as const, at)),
					await getCode(Object.assign({ address: TOKEN } as const, at))
				];
			};

			expect(await read(1)).toEqual([5n, 1n, '0x60']);
			expect(await read(SEPOLIA)).toEqual([6n, 2n, '0x61']);
		});

		it('answers a call that names the chain the app reads with what the call that named none read', async () => {
			sent.readContract.mockResolvedValue(5n);

			await readContract(balanceOf(ALICE));
			await readContract({ ...balanceOf(ALICE), chainId: 1 } as never);

			expect(sent.readContract).toHaveBeenCalledTimes(1);
		});
	});

	// Every call that names no block names the one the chain's head was last
	// seen at, so what is read together is read of one state of the chain
	describe('at the block the chain was last seen at', () => {
		const BLOCK_TIME_MS = blockTimeOf(1);
		const lacking = () => new Error('RPC Request failed.\nDetails: header not found');
		// The number of the block each call named: by its hash, or by its
		// number where the read named one itself
		const blocksOf = (send: { mock: { calls: unknown[][] } }) =>
			send.mock.calls.map(([, sentCall]) => {
				const call = sentCall as { blockHash?: string; blockNumber?: bigint };
				return call.blockHash ? BigInt(`0x${call.blockHash.slice(3)}`) : call.blockNumber;
			});
		const mined = (number: bigint, branch = 0) => ({
			blockNumber: number,
			blockHash: blockAt(number, branch).hash
		});

		beforeEach(() => {
			vi.useFakeTimers();
			sent.getBlock.mockResolvedValue(blockAt(100n));
			sent.readContract.mockResolvedValue(5n);
		});

		afterEach(() => {
			vi.useRealTimers();
			sent.getBlock.mockImplementation(async () => blockAt(1n));
			sent.getClient.mockImplementation(({ chainId }) => clientOn(chainId));
		});

		// A head is a chain's for a block's time of that chain, which its chain
		// in the config says: 2 s on one is no 12 s on another
		it('asks a chain for its head again after a block’s time of that chain', async () => {
			configure({
				wagmi: {
					chains: [{ id: 1 }, { id: 10, blockTime: 2_000 }],
					getClient: sent.getClient
				} as unknown as Config
			});
			try {
				const headsOf = (chain: number) =>
					sent.getBlock.mock.calls.filter(([client]) => chainOf(client) === chain).length;
				for (const chainId of [1, 10]) await readContract({ ...balanceOf(ALICE), chainId });
				await vi.advanceTimersByTimeAsync(2_000);
				for (const chainId of [1, 10]) await readContract({ ...balanceOf(ALICE), chainId });

				expect([headsOf(1), headsOf(10)]).toEqual([1, 2]);
			} finally {
				configure({ wagmi: config });
			}
		});

		it('asks for the head once, and names its block in every call made since', async () => {
			sent.readContracts.mockResolvedValue([{ status: 'success', result: 7n }]);
			sent.getBalance.mockResolvedValue(9n);
			sent.simulateContract.mockResolvedValue({ result: 1n });

			await Promise.all([
				readContract(balanceOf(ALICE)),
				readContracts({ contracts: [totalSupply] }),
				getBalance({ address: ALICE }),
				simulateRead({ ...balanceOf(BOB), account: BOB } as never)
			]);

			expect(sent.getBlock).toHaveBeenCalledTimes(1);
			expect(sent.getBlock).toHaveBeenCalledWith(clientOn(1), { blockTag: 'latest' });
			for (const send of [
				sent.readContract,
				sent.readContracts,
				sent.getBalance,
				sent.simulateContract
			])
				expect(blocksOf(send)).toEqual([100n]);
		});

		it('sends a call that names its own block or tag as it is, and asks for no head', async () => {
			await readContract({ ...balanceOf(ALICE), blockNumber: 7n });
			await readContract({ ...balanceOf(ALICE), blockTag: 'pending' });
			await readContract({ ...balanceOf(ALICE), blockHash: blockAt(7n).hash });
			await getBalance({ address: ALICE, blockTag: 'pending' });
			await readContracts({ contracts: [] });

			expect(sent.getBlock).not.toHaveBeenCalled();
			expect(
				sent.readContract.mock.calls.map(([, call]) => [call.blockNumber, call.blockTag])
			).toEqual([
				[7n, undefined],
				[undefined, 'pending'],
				[undefined, undefined]
			]);
			// The hash it named, and nothing the layer adds to one of its own
			expect(sent.readContract.mock.calls[2]![1]).toMatchObject({ blockHash: blockAt(7n).hash });
			expect(sent.readContract.mock.calls[2]![1]).not.toHaveProperty('requireCanonical');
		});

		it('asks for the head again once the chain is asked anew, and reads at it', async () => {
			await readContract(balanceOf(ALICE));
			sent.getBlock.mockResolvedValue(blockAt(101n));
			chainMoved();

			await readContract(balanceOf(ALICE));

			expect(sent.getBlock).toHaveBeenCalledTimes(2);
			expect(blocksOf(sent.readContract)).toEqual([100n, 101n]);
		});

		it('asks for the head again a block time after it last did, and not before', async () => {
			await readContract(balanceOf(ALICE));
			sent.getBlock.mockResolvedValue(blockAt(101n));

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
			await readContract(balanceOf(BOB));
			expect(sent.getBlock).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(1);
			await readContract(totalSupply);
			expect(sent.getBlock).toHaveBeenCalledTimes(2);
			expect(blocksOf(sent.readContract)).toEqual([100n, 100n, 101n]);
		});

		it('never reads at a block before one it read at: a head reported lower leaves it there', async () => {
			await readContract(balanceOf(ALICE));
			// A node that lags behind the one that answered before
			sent.getBlock.mockResolvedValue(blockAt(99n));
			chainMoved();

			await readContract(balanceOf(ALICE));

			expect(blocksOf(sent.readContract)).toEqual([100n, 100n]);
		});

		it('fails the calls that wait on a head that could not be asked for, and asks again for the next', async () => {
			sent.getBlock.mockRejectedValueOnce(new Error('rpc down'));

			await expect(readContract(balanceOf(ALICE))).rejects.toThrow('rpc down');
			expect(sent.readContract).not.toHaveBeenCalled();

			expect(await readContract(balanceOf(ALICE))).toBe(5n);
			expect(blocksOf(sent.readContract)).toEqual([100n]);
		});

		// A transaction sent from elsewhere landed: the layer was told of no block
		it('asks for the head again for what is read after an invalidation', async () => {
			await readContract(balanceOf(ALICE));
			sent.getBlock.mockResolvedValue(blockAt(101n));

			void invalidate();
			await readContract(balanceOf(ALICE));

			expect(blocksOf(sent.readContract)).toEqual([100n, 101n]);
		});

		describe('after a transaction of the app’s was mined', () => {
			it('stays at the block it reads at when the transaction was mined in an earlier one', async () => {
				await readContract(balanceOf(ALICE));

				noteMinedBlock(1, mined(99n));
				await readContract(balanceOf(BOB));

				expect(blocksOf(sent.readContract)).toEqual([100n, 100n]);
			});

			it('reads at the block it was mined in, though the head asked for is behind it', async () => {
				await readContract(balanceOf(ALICE));
				// The node asked for the head has not seen the block yet
				sent.getBlock.mockResolvedValue(blockAt(104n));

				noteMinedBlock(1, mined(105n));
				void invalidate([]);
				await readContract(balanceOf(ALICE));

				expect(blocksOf(sent.readContract)).toEqual([100n, 105n]);
			});

			it('sends the same call again at that block, though it was answered a moment ago', async () => {
				await readContract(balanceOf(ALICE));

				noteMinedBlock(1, mined(105n));
				await readContract(balanceOf(ALICE));
				await readContracts({ contracts: [balanceOf(ALICE)] }).catch(() => {});
				sent.getBalance.mockResolvedValue(9n);
				await getBalance({ address: ALICE });
				noteMinedBlock(1, mined(106n));
				await getBalance({ address: ALICE });

				expect(blocksOf(sent.readContract)).toEqual([100n, 105n]);
				// Answered by the single call made at the same block
				expect(sent.readContracts).not.toHaveBeenCalled();
				expect(blocksOf(sent.getBalance)).toEqual([105n, 106n]);
			});
		});

		describe('where the head is pushed', () => {
			it('reads at the head pushed and asks for none, also once the chain is asked anew', async () => {
				chainHeadSeen(headAt(200n));

				await readContract(balanceOf(ALICE));
				chainMoved();
				await readContract(balanceOf(ALICE));

				expect(sent.getBlock).not.toHaveBeenCalled();
				expect(blocksOf(sent.readContract)).toEqual([200n, 200n]);
			});

			it('asks for the head once none has been pushed for a block time', async () => {
				chainHeadSeen(headAt(200n));
				sent.getBlock.mockResolvedValue(blockAt(201n));

				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
				await readContract(balanceOf(ALICE));
				expect(sent.getBlock).not.toHaveBeenCalled();

				await vi.advanceTimersByTimeAsync(1);
				await readContract(balanceOf(BOB));
				expect(blocksOf(sent.readContract)).toEqual([200n, 201n]);
			});

			it('is the head still while the same block is pushed again', async () => {
				chainHeadSeen(headAt(200n));
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
				// A transaction of the app’s was mined in it, and then it is pushed
				noteMinedBlock(1, mined(201n));
				chainHeadSeen(headAt(201n));

				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
				chainMoved();
				await readContract(balanceOf(ALICE));

				expect(sent.getBlock).not.toHaveBeenCalled();
				expect(blocksOf(sent.readContract)).toEqual([201n]);
			});

			// The block a transaction was mined in, pushed once the chain was asked
			// anew: no pin is held then, and the head pushed is one
			it('is the head when the block it was last pinned to is pushed with no pin held', async () => {
				noteMinedBlock(1, mined(250n));
				chainMoved();
				chainHeadSeen(headAt(250n));

				await readContract(balanceOf(ALICE));

				expect(sent.getBlock).not.toHaveBeenCalled();
				expect(blocksOf(sent.readContract)).toEqual([250n]);
			});

			it('reads at no head pushed that is before a block it read at', async () => {
				noteMinedBlock(1, mined(300n));
				chainHeadSeen(headAt(299n));

				await readContract(balanceOf(ALICE));

				expect(blocksOf(sent.readContract)).toEqual([300n]);
			});
		});

		describe('of a node that does not hold the block yet', () => {
			it('asks a single call again, at the same block, until the node holds it', async () => {
				sent.readContract
					.mockRejectedValueOnce(lacking())
					.mockRejectedValueOnce(new Error('wrapped by viem', { cause: lacking() }))
					.mockResolvedValue(5n);

				const answer = readContract(balanceOf(ALICE));
				await vi.advanceTimersByTimeAsync(0);
				expect(sent.readContract).toHaveBeenCalledTimes(1);
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

				expect(await answer).toBe(5n);
				expect(blocksOf(sent.readContract)).toEqual([100n, 100n, 100n]);
			});

			it('asks a batch again when a call of it failed for that, and each kind of read', async () => {
				sent.readContracts
					.mockResolvedValueOnce([
						{ status: 'failure', error: lacking() },
						{ status: 'failure', error: lacking() }
					])
					.mockResolvedValue([
						{ status: 'success', result: 7n },
						{ status: 'success', result: 100n }
					]);
				sent.getBalance.mockRejectedValueOnce(lacking()).mockResolvedValue(9n);
				sent.simulateContract.mockRejectedValueOnce(lacking()).mockResolvedValue({ result: 1n });

				const answers = Promise.all([
					readContracts({ contracts: [balanceOf(BOB), totalSupply], allowFailure: false }),
					getBalance({ address: ALICE }),
					simulateRead({ ...balanceOf(BOB), account: BOB } as never)
				]);
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

				expect(await answers).toEqual([[7n, 100n], 9n, { result: 1n }]);
				for (const send of [sent.readContracts, sent.getBalance, sent.simulateContract])
					expect(blocksOf(send)).toEqual([100n, 100n]);
			});

			it('gives up on a node that never comes to hold it, with what the node said', async () => {
				sent.readContract.mockRejectedValue(lacking());
				sent.readContracts.mockResolvedValue([{ status: 'failure', error: lacking() }]);

				const single = readContract(balanceOf(ALICE));
				const batch = readContracts({ contracts: [totalSupply] });
				single.catch(() => {});
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

				await expect(single).rejects.toThrow('header not found');
				expect(await batch).toEqual([{ status: 'failure', error: lacking() }]);
				expect(sent.readContract).toHaveBeenCalledTimes(7);
				expect(sent.readContracts).toHaveBeenCalledTimes(7);
			});

			it('asks nothing again that failed for another reason', async () => {
				sent.readContract.mockRejectedValue(new Error('execution reverted'));
				sent.readContracts.mockResolvedValue([
					{ status: 'failure', error: new Error('execution reverted') }
				]);

				const single = readContract(balanceOf(ALICE));
				const batch = readContracts({ contracts: [totalSupply] });
				single.catch(() => {});
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

				await expect(single).rejects.toThrow('execution reverted');
				await batch;
				expect(sent.readContract).toHaveBeenCalledTimes(1);
				expect(sent.readContracts).toHaveBeenCalledTimes(1);
			});

			// A hash the node does not hold yet, in geth's words for one
			it('asks again for a hash the node does not hold yet', async () => {
				sent.readContract
					.mockRejectedValueOnce(new Error('Details: header for hash not found'))
					.mockResolvedValue(5n);

				const answer = readContract(balanceOf(ALICE));
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

				expect(await answer).toBe(5n);
				expect(sent.readContract).toHaveBeenCalledTimes(2);
			});
		});

		// A block is its number and its hash: another block at a number
		// already learnt is the chain reorganised
		describe('where the chain was reorganised', () => {
			const hashesOf = (send: { mock: { calls: unknown[][] } }) =>
				send.mock.calls.map(([, call]) => (call as { blockHash?: string }).blockHash);
			const left = () =>
				new Error('RPC Request failed.\nDetails: hash 0x… is not currently canonical');

			it('names the hash of the head, and has the node refuse a block that left the chain', async () => {
				sent.readContracts.mockResolvedValue([{ status: 'success', result: 7n }]);

				await readContract(balanceOf(ALICE));
				await readContracts({ contracts: [totalSupply] });

				for (const send of [sent.readContract, sent.readContracts])
					expect(send.mock.calls[0]![1]).toMatchObject({
						blockHash: blockAt(100n).hash,
						requireCanonical: true
					});
				expect(sent.readContract.mock.calls[0]![1]).not.toHaveProperty('blockNumber');
			});

			it('reads at another block of the same number once the head asked for is one', async () => {
				await readContract(balanceOf(ALICE));
				sent.getBlock.mockResolvedValue(blockAt(100n, 1));
				chainMoved();

				await readContract(balanceOf(ALICE));

				expect(hashesOf(sent.readContract)).toEqual([blockAt(100n).hash, blockAt(100n, 1).hash]);
			});

			it('reads at a block below the one before when it is another block of a number already learnt', async () => {
				await readContract(balanceOf(ALICE));
				sent.getBlock.mockResolvedValue(blockAt(101n));
				chainMoved();
				await readContract(balanceOf(ALICE));

				// The branch it turned to is one block shorter, for now
				sent.getBlock.mockResolvedValue(blockAt(100n, 1));
				chainMoved();
				await readContract(balanceOf(ALICE));
				// And the same lower block again is no reorganisation: it stays there
				chainMoved();
				await readContract(balanceOf(BOB));

				expect(hashesOf(sent.readContract)).toEqual([
					blockAt(100n).hash,
					blockAt(101n).hash,
					blockAt(100n, 1).hash,
					blockAt(100n, 1).hash
				]);
			});

			it('reads at a pushed block of a number already pushed, and at the block a transaction was mined in again', async () => {
				chainHeadSeen(headAt(200n));
				chainHeadSeen(headAt(201n));
				chainHeadSeen(headAt(200n, 1));
				await readContract(balanceOf(ALICE));

				noteMinedBlock(1, mined(200n, 2));
				await readContract(balanceOf(ALICE));

				expect(hashesOf(sent.readContract)).toEqual([blockAt(200n, 1).hash, blockAt(200n, 2).hash]);
				expect(sent.getBlock).not.toHaveBeenCalled();
			});

			// A node that holds the block and has not made it its head yet says
			// the same as one whose chain was reorganised: it is asked again
			it('asks again a node that does not count the block part of the chain yet', async () => {
				sent.readContract.mockRejectedValueOnce(left()).mockResolvedValue(6n);

				const answer = readContract(balanceOf(ALICE));
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

				expect(await answer).toBe(6n);
				expect(hashesOf(sent.readContract)).toEqual([blockAt(100n).hash, blockAt(100n).hash]);
				expect(sent.getBlock).toHaveBeenCalledTimes(1);
			});

			it('fails a call the node goes on saying is of a block that left the chain, and asks for the head anew', async () => {
				await readContract(balanceOf(ALICE));
				sent.readContract.mockRejectedValue(left());
				// The branch the node turned to, a block shorter
				sent.getBlock.mockResolvedValue(blockAt(99n, 1));

				const gone = readContract(balanceOf(BOB));
				gone.catch(() => {});
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
				await expect(gone).rejects.toThrow('not currently canonical');
				// Asked seven times at the block, as a node that lacks it is
				expect(sent.readContract).toHaveBeenCalledTimes(8);

				sent.readContract.mockResolvedValue(6n);
				expect(await readContract(balanceOf(BOB))).toBe(6n);
				expect(sent.getBlock).toHaveBeenCalledTimes(2);
				expect(hashesOf(sent.readContract).at(-1)).toBe(blockAt(99n, 1).hash);
			});

			it('asks for the head anew when a call of a batch went on failing for that', async () => {
				sent.readContracts.mockResolvedValue([{ status: 'failure', error: left() }]);
				sent.getBlock.mockResolvedValueOnce(blockAt(100n)).mockResolvedValue(blockAt(100n, 1));

				const batch = readContracts({ contracts: [totalSupply] });
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
				await batch;
				await readContract(balanceOf(ALICE));

				expect(sent.readContracts).toHaveBeenCalledTimes(7);
				expect(sent.getBlock).toHaveBeenCalledTimes(2);
				expect(hashesOf(sent.readContract)).toEqual([blockAt(100n, 1).hash]);
			});
		});

		// Where the client batches through Multicall3 the layer puts a tick's
		// calls in one request itself (chainRouteTable.test.ts and
		// chainWireTable.test.ts say how, and what becomes of each answer)
		describe('through the chain’s client', () => {
			beforeEach(() => {
				vi.useRealTimers();
			});

			const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
			const chain = (contracts?: object) => ({
				id: 1,
				nativeCurrency: { decimals: 18, symbol: 'ETH' },
				contracts
			});
			const batching = {
				batch: { multicall: true },
				chain: chain({ multicall3: { address: MULTICALL3 } })
			};
			const at100 = { blockHash: blockAt(100n).hash, requireCanonical: true };
			// What a request's calls are answered with: `outcome` for each of a
			// read's own, and the block's number where it is asked
			const answering = (outcome: unknown) =>
				sent.multicall.mockImplementation(async (_client, { contracts }) =>
					(contracts as { functionName: string }[]).map(({ functionName }) =>
						functionName === 'getBlockNumber' ? { status: 'success', result: 100n } : outcome
					)
				);
			const ownCalls = () =>
				sent.multicall.mock.calls.map(([, { contracts }]) =>
					(contracts as { functionName: string }[]).filter(
						({ functionName }) => functionName !== 'getBlockNumber'
					)
				);

			it('sends a single call through Multicall3 where the client batches through it', async () => {
				sent.getClient.mockReturnValue(batching);
				answering({ status: 'success', result: 5n });

				expect(await readContract(balanceOf(ALICE))).toBe(5n);

				expect(sent.getClient).toHaveBeenCalledWith({ chainId: 1 });
				expect(sent.readContract).not.toHaveBeenCalled();
				// As one request, which the client is not left to merge with another
				expect(sent.multicall).toHaveBeenCalledExactlyOnceWith(
					{ ...batching, batch: undefined },
					expect.objectContaining(at100)
				);
				expect(ownCalls()).toMatchObject([[balanceOf(ALICE)]]);
			});

			it('throws what the call of such a request failed with', async () => {
				sent.getClient.mockReturnValue(batching);
				const reverted = new Error('execution reverted');
				answering({ status: 'failure', error: reverted });

				await expect(readContract(balanceOf(ALICE))).rejects.toBe(reverted);
			});

			// A request that hands back less than it was asked says nothing of
			// why: the layer's own error says so, by its reason, and the node is
			// not asked again as one that answered at another block is
			it('fails a read whose request handed back nothing, once', async () => {
				sent.getClient.mockReturnValue(batching);
				sent.multicall.mockResolvedValue([]);

				await expect(readContract(balanceOf(ALICE))).rejects.toMatchObject({
					name: 'Web3ReadError',
					reason: 'unanswered',
					message: 'The request brought no answer'
				});
				expect(sent.multicall).toHaveBeenCalledTimes(1);
			});

			it('fails a call its request said its block and nothing else for', async () => {
				sent.getClient.mockReturnValue(batching);
				sent.multicall.mockResolvedValue([{ status: 'success', result: 100n }]);

				await expect(readContract(balanceOf(ALICE))).rejects.toMatchObject({
					name: 'Web3ReadError',
					reason: 'unanswered',
					message: 'The request brought no answer for its call'
				});
			});

			// A reader takes one call's failure as the contract's answer (no such
			// function, no such loan): one the RPC never answered is none
			it('tells a call that failed from a request that did, to a batch whose calls another reader made', async () => {
				sent.getClient.mockReturnValue(batching);
				const reverted = new Error('execution reverted');
				answering({ status: 'failure', error: reverted });
				const [single, batch] = await Promise.allSettled([
					readContract(balanceOf(ALICE)),
					readContracts({ contracts: [balanceOf(ALICE)] })
				]);
				expect(single).toMatchObject({ reason: reverted });
				expect(batch).toMatchObject({ value: [{ status: 'failure', error: reverted }] });

				const down = new Error('HTTP request failed.');
				sent.multicall.mockImplementation(async (_client, { contracts }) =>
					(contracts as unknown[]).map(() => ({ status: 'failure', error: down }))
				);
				const failed = await Promise.allSettled([
					readContract(balanceOf(BOB)),
					readContracts({ contracts: [balanceOf(BOB)] })
				]);
				expect(failed).toMatchObject([{ reason: down }, { reason: down }]);

				// Nor is one that viem could make nothing of
				sent.multicall.mockRejectedValue(down);
				const garbled = await Promise.allSettled([
					readContract(totalSupply),
					readContracts({ contracts: [totalSupply] })
				]);
				expect(garbled).toMatchObject([{ reason: down }, { reason: down }]);
			});

			it('sends a call that names more than the contract’s own as itself, and every call where the client batches none', async () => {
				sent.getClient.mockReturnValue(batching);
				await readContract({ ...balanceOf(ALICE), account: BOB });
				sent.getClient.mockReturnValue({ chain: batching.chain });
				await readContract(balanceOf(BOB));

				expect(sent.multicall).not.toHaveBeenCalled();
				expect(sent.readContracts).not.toHaveBeenCalled();
				expect(sent.readContract.mock.calls.map(([, call]) => call)).toEqual([
					{ ...balanceOf(ALICE), account: BOB, ...at100 },
					{ ...balanceOf(BOB), ...at100 }
				]);
			});

			it('reads a balance through Multicall3 where the client batches through it, as viem says one', async () => {
				sent.getClient.mockReturnValue(batching);
				answering({ status: 'success', result: 9n });

				expect(await getBalance({ address: ALICE })).toBe(9n);

				expect(sent.getBalance).not.toHaveBeenCalled();
				expect(ownCalls()).toMatchObject([
					[{ address: MULTICALL3, functionName: 'getEthBalance', args: [ALICE] }]
				]);
			});

			it('reads a balance by viem’s own read, at the hash, where the client batches none', async () => {
				const client = { chain: chain() };
				sent.getClient.mockReturnValue(client);
				sent.getBalance.mockResolvedValue(9n);

				expect(await getBalance({ address: ALICE })).toBe(9n);

				expect(sent.multicall).not.toHaveBeenCalled();
				expect(sent.getBalance).toHaveBeenCalledWith(client, { address: ALICE, ...at100 });
			});

			// viem's `multicall` has nothing to send it through there
			it('sends a batch call by call, each at the hash, on a chain with no Multicall3', async () => {
				sent.getClient.mockReturnValue({ chain: chain() });
				const reverted = new Error('execution reverted');
				sent.readContract.mockResolvedValueOnce(7n).mockRejectedValueOnce(reverted);

				const results = await readContracts({ contracts: [totalSupply, balanceOf(BOB)] });

				expect(results).toEqual([
					{ status: 'success', result: 7n },
					{ status: 'failure', error: reverted }
				]);
				expect(sent.readContracts).not.toHaveBeenCalled();
				expect(sent.readContract.mock.calls.map(([, call]) => call)).toEqual([
					{ ...totalSupply, ...at100 },
					{ ...balanceOf(BOB), ...at100 }
				]);
			});
		});
	});
});
