import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Config } from '@wagmi/core';
import { erc20Abi } from 'viem';

const sent = vi.hoisted(() => ({
	getBlockNumber: vi.fn(async () => 1n),
	readContract: vi.fn(),
	readContracts: vi.fn(),
	getBalance: vi.fn(),
	simulateContract: vi.fn()
}));

vi.mock('@wagmi/core', () => sent);

import { getBalance, readContract, readContracts, simulateRead } from '#lib/web3state/chain.js';
import { chainHeadSeen } from '#lib/web3state/blockClock.js';
import { chainMoved } from '#lib/web3state/calls.js';
import { config as settings, configure } from '#lib/web3state/config.js';
import { invalidate } from '#lib/web3state/invalidation.js';
import { noteMinedBlock } from '#lib/web3state/mining.js';

const config = {} as Config;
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

		const first = await readContract(config, balanceOf(ALICE));
		const second = await readContract(config, balanceOf(ALICE.toLowerCase() as `0x${string}`));

		expect([first, second]).toEqual([5n, 5n]);
		expect(sent.readContract).toHaveBeenCalledTimes(1);
		expect(sent.readContract).toHaveBeenCalledWith(config, {
			...balanceOf(ALICE),
			chainId: 1,
			blockNumber: 1n
		});
	});

	it('answers a call of a batch with what the single call read, and sends the rest', async () => {
		sent.readContract.mockResolvedValue(5n);
		await readContract(config, balanceOf(ALICE));
		sent.readContracts.mockResolvedValue([
			{ status: 'success', result: 7n },
			{ status: 'success', result: 100n }
		]);

		const results = await readContracts(config, {
			contracts: [balanceOf(BOB), balanceOf(ALICE), totalSupply]
		});

		expect(sent.readContracts).toHaveBeenCalledTimes(1);
		expect(sent.readContracts.mock.calls[0]![1].contracts).toEqual([balanceOf(BOB), totalSupply]);
		expect(results).toEqual([
			{ status: 'success', result: 7n },
			{ status: 'success', result: 5n },
			{ status: 'success', result: 100n }
		]);
	});

	it('answers a single call with what a batch read', async () => {
		sent.readContracts.mockResolvedValue([{ status: 'success', result: 7n }]);
		await readContracts(config, { contracts: [balanceOf(BOB)] });

		expect(await readContract(config, balanceOf(BOB))).toBe(7n);
		expect(sent.readContract).not.toHaveBeenCalled();
	});

	it('sends nothing for a batch that is all answered', async () => {
		sent.readContracts.mockResolvedValue([{ status: 'success', result: 7n }]);
		await readContracts(config, { contracts: [balanceOf(BOB)] });

		const again = await readContracts(config, { contracts: [balanceOf(BOB)] });

		expect(again).toEqual([{ status: 'success', result: 7n }]);
		expect(sent.readContracts).toHaveBeenCalledTimes(1);
	});

	// A reader of a list reads nothing for an empty one, with no guard of its own
	it('sends nothing for a batch of no calls', async () => {
		expect(await readContracts(config, { contracts: [] })).toEqual([]);
		expect(sent.readContracts).not.toHaveBeenCalled();
	});

	// Each call's own outcome is asked for, whatever the reader allows
	it('hands back the values alone to a reader that allows no failure', async () => {
		sent.readContracts.mockResolvedValue([
			{ status: 'success', result: 7n },
			{ status: 'success', result: 100n }
		]);

		const results = await readContracts(config, {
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

		const results = await readContracts(config, { contracts: [balanceOf(BOB), totalSupply] });

		expect(results).toEqual([
			{ status: 'success', result: 7n },
			{ status: 'failure', error: reverted }
		]);
		sent.readContracts.mockResolvedValueOnce([{ status: 'success', result: 100n }]);
		expect(await readContracts(config, { contracts: [balanceOf(BOB), totalSupply] })).toEqual([
			{ status: 'success', result: 7n },
			{ status: 'success', result: 100n }
		]);
		expect(sent.readContracts.mock.calls[1]![1].contracts).toEqual([totalSupply]);
	});

	// A batch that could not be sent is no call's own failure
	it('throws what a batch that could not be sent threw, as wagmi does', async () => {
		const down = new Error('rpc down');
		sent.readContracts.mockRejectedValueOnce(down);

		await expect(readContracts(config, { contracts: [balanceOf(BOB), totalSupply] })).rejects.toBe(
			down
		);
	});

	it('throws the failure of the first call that failed, to a reader that allows none', async () => {
		const reverted = new Error('totalSupply reverted');
		sent.readContracts.mockResolvedValueOnce([
			{ status: 'success', result: 7n },
			{ status: 'failure', error: reverted }
		]);

		await expect(
			readContracts(config, { allowFailure: false, contracts: [balanceOf(BOB), totalSupply] })
		).rejects.toBe(reverted);
	});

	it('throws what a batch that could not be sent threw, to a reader that allows no failure', async () => {
		const down = new Error('rpc down');
		sent.readContracts.mockRejectedValueOnce(down);

		await expect(
			readContracts(config, { allowFailure: false, contracts: [balanceOf(BOB)] })
		).rejects.toBe(down);
	});

	// One call's revert is that call's, and nobody else's who joined the batch
	it("does not fail another reader's call with the revert of a call beside it", async () => {
		const reverted = new Error('totalSupply reverted');
		sent.readContracts.mockResolvedValueOnce([
			{ status: 'success', result: 7n },
			{ status: 'failure', error: reverted }
		]);

		const strict = readContracts(config, {
			allowFailure: false,
			contracts: [balanceOf(BOB), totalSupply]
		});
		// Asked in the same block, it joins the batch's request
		const alone = readContract(config, balanceOf(BOB));

		await expect(strict).rejects.toBe(reverted);
		await expect(alone).resolves.toBe(7n);
		expect(sent.readContract).not.toHaveBeenCalled();
	});

	it('reads a call at another block, or as another sender, apart', async () => {
		sent.readContract.mockResolvedValue(5n);

		await readContract(config, balanceOf(ALICE));
		await readContract(config, { ...balanceOf(ALICE), blockNumber: 100n });
		await readContract(config, { ...balanceOf(ALICE), account: BOB });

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

		const first = await simulateRead(config, fetchPrice);
		const second = await simulateRead(config, fetchPrice);
		await simulateRead(config, { ...fetchPrice, account: ALICE });

		expect([first, second]).toEqual([answer, answer]);
		expect(sent.simulateContract).toHaveBeenCalledTimes(2);
		expect(sent.simulateContract).toHaveBeenCalledWith(config, {
			...fetchPrice,
			chainId: 1,
			blockNumber: 1n
		});
	});

	// The same call, as the same sender, read as a view is another request
	it('keeps a simulation apart from a read of the same call', async () => {
		const asBob = { ...balanceOf(ALICE), account: BOB } as const;
		sent.readContract.mockResolvedValue(5n);
		sent.simulateContract.mockResolvedValue({ result: 6n, request: {} });

		await readContract(config, asBob);
		const simulated = await simulateRead(config, asBob as never);

		expect(simulated).toEqual({ result: 6n, request: {} });
		expect(sent.simulateContract).toHaveBeenCalledTimes(1);
	});

	it('reads an account’s ETH once', async () => {
		sent.getBalance.mockResolvedValue({ value: 3n, decimals: 18, symbol: 'ETH' });

		const first = await getBalance(config, { address: ALICE });
		const second = await getBalance(config, { address: ALICE.toLowerCase() as `0x${string}` });
		await getBalance(config, { address: BOB });

		expect([first.value, second.value]).toEqual([3n, 3n]);
		expect(sent.getBalance).toHaveBeenCalledTimes(2);
	});

	describe('on the chain the app reads', () => {
		const told = settings.chain;
		const SEPOLIA = 11155111;

		afterEach(() => {
			configure({ chain: told });
		});

		// What wagmi's config is turned to is not asked: the layer names the chain
		it('sends each kind of read on the chain the app reads, and one that names a chain on that one', async () => {
			configure({ chain: { id: () => SEPOLIA } });
			sent.readContract.mockResolvedValue(5n);
			sent.readContracts.mockResolvedValue([{ status: 'success', result: 7n }]);
			sent.getBalance.mockResolvedValue({ value: 9n });

			await readContract(config, balanceOf(ALICE));
			await readContract(config, { ...balanceOf(BOB), chainId: 1 } as never);
			await readContracts(config, { contracts: [totalSupply] });
			await getBalance(config, { address: ALICE });

			expect(sent.readContract.mock.calls.map(([, call]) => call.chainId)).toEqual([SEPOLIA, 1]);
			expect(sent.readContracts.mock.calls[0]![1].chainId).toBe(SEPOLIA);
			expect(sent.getBalance.mock.calls[0]![1].chainId).toBe(SEPOLIA);
		});

		it('asks another chain the same call, within the block, and is answered by what that chain held on the turn back', async () => {
			let chain = 1;
			configure({ chain: { id: () => chain } });
			sent.readContract.mockImplementation(async (_config, call) => (call.chainId === 1 ? 5n : 6n));
			sent.readContracts.mockImplementation(async (_config, batch) => [
				{ status: 'success', result: batch.chainId === 1 ? 100n : 200n }
			]);
			sent.getBalance.mockImplementation(async (_config, asked) => ({
				value: asked.chainId === 1 ? 1n : 2n
			}));
			const read = async () => [
				await readContract(config, balanceOf(ALICE)),
				(await readContracts(config, { contracts: [totalSupply], allowFailure: false }))[0],
				(await getBalance(config, { address: ALICE })).value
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

		it('answers a call that names the chain the app reads with what the call that named none read', async () => {
			sent.readContract.mockResolvedValue(5n);

			await readContract(config, balanceOf(ALICE));
			await readContract(config, { ...balanceOf(ALICE), chainId: 1 } as never);

			expect(sent.readContract).toHaveBeenCalledTimes(1);
		});
	});

	// Every call that names no block names the one the chain's head was last
	// seen at, so what is read together is read of one state of the chain
	describe('at the block the chain was last seen at', () => {
		const { blockTimeMs: BLOCK_TIME_MS } = settings;
		const lacking = () => new Error('RPC Request failed.\nDetails: header not found');
		const blocksOf = (send: { mock: { calls: unknown[][] } }) =>
			send.mock.calls.map(([, call]) => (call as { blockNumber?: bigint }).blockNumber);

		beforeEach(() => {
			vi.useFakeTimers();
			sent.getBlockNumber.mockResolvedValue(100n);
			sent.readContract.mockResolvedValue(5n);
		});

		afterEach(() => {
			vi.useRealTimers();
			sent.getBlockNumber.mockImplementation(async () => 1n);
		});

		it('asks for the head once, and names its block in every call made since', async () => {
			sent.readContracts.mockResolvedValue([{ status: 'success', result: 7n }]);
			sent.getBalance.mockResolvedValue({ value: 9n });
			sent.simulateContract.mockResolvedValue({ result: 1n });

			await Promise.all([
				readContract(config, balanceOf(ALICE)),
				readContracts(config, { contracts: [totalSupply] }),
				getBalance(config, { address: ALICE }),
				simulateRead(config, { ...balanceOf(BOB), account: BOB } as never)
			]);

			expect(sent.getBlockNumber).toHaveBeenCalledTimes(1);
			expect(sent.getBlockNumber).toHaveBeenCalledWith(config, { chainId: 1, cacheTime: 0 });
			for (const send of [
				sent.readContract,
				sent.readContracts,
				sent.getBalance,
				sent.simulateContract
			])
				expect(blocksOf(send)).toEqual([100n]);
		});

		it('sends a call that names its own block or tag as it is, and asks for no head', async () => {
			await readContract(config, { ...balanceOf(ALICE), blockNumber: 7n });
			await readContract(config, { ...balanceOf(ALICE), blockTag: 'pending' });
			await getBalance(config, { address: ALICE, blockTag: 'pending' });
			await readContracts(config, { contracts: [] });

			expect(sent.getBlockNumber).not.toHaveBeenCalled();
			expect(
				sent.readContract.mock.calls.map(([, call]) => [call.blockNumber, call.blockTag])
			).toEqual([
				[7n, undefined],
				[undefined, 'pending']
			]);
		});

		it('asks for the head again once the chain is asked anew, and reads at it', async () => {
			await readContract(config, balanceOf(ALICE));
			sent.getBlockNumber.mockResolvedValue(101n);
			chainMoved();

			await readContract(config, balanceOf(ALICE));

			expect(sent.getBlockNumber).toHaveBeenCalledTimes(2);
			expect(blocksOf(sent.readContract)).toEqual([100n, 101n]);
		});

		it('asks for the head again a block time after it last did, and not before', async () => {
			await readContract(config, balanceOf(ALICE));
			sent.getBlockNumber.mockResolvedValue(101n);

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
			await readContract(config, balanceOf(BOB));
			expect(sent.getBlockNumber).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(1);
			await readContract(config, totalSupply);
			expect(sent.getBlockNumber).toHaveBeenCalledTimes(2);
			expect(blocksOf(sent.readContract)).toEqual([100n, 100n, 101n]);
		});

		it('never reads at a block before one it read at: a head reported lower leaves it there', async () => {
			await readContract(config, balanceOf(ALICE));
			// A node that lags behind the one that answered before
			sent.getBlockNumber.mockResolvedValue(99n);
			chainMoved();

			await readContract(config, balanceOf(ALICE));

			expect(blocksOf(sent.readContract)).toEqual([100n, 100n]);
		});

		it('fails the calls that wait on a head that could not be asked for, and asks again for the next', async () => {
			sent.getBlockNumber.mockRejectedValueOnce(new Error('rpc down'));

			await expect(readContract(config, balanceOf(ALICE))).rejects.toThrow('rpc down');
			expect(sent.readContract).not.toHaveBeenCalled();

			expect(await readContract(config, balanceOf(ALICE))).toBe(5n);
			expect(blocksOf(sent.readContract)).toEqual([100n]);
		});

		// A transaction sent from elsewhere landed: the layer was told of no block
		it('asks for the head again for what is read after an invalidation', async () => {
			await readContract(config, balanceOf(ALICE));
			sent.getBlockNumber.mockResolvedValue(101n);

			void invalidate();
			await readContract(config, balanceOf(ALICE));

			expect(blocksOf(sent.readContract)).toEqual([100n, 101n]);
		});

		describe('after a transaction of the app’s was mined', () => {
			it('stays at the block it reads at when the transaction was mined in an earlier one', async () => {
				await readContract(config, balanceOf(ALICE));

				noteMinedBlock(99n);
				await readContract(config, balanceOf(BOB));

				expect(blocksOf(sent.readContract)).toEqual([100n, 100n]);
			});

			it('reads at the block it was mined in, though the head asked for is behind it', async () => {
				await readContract(config, balanceOf(ALICE));
				// The node asked for the head has not seen the block yet
				sent.getBlockNumber.mockResolvedValue(104n);

				noteMinedBlock(105n);
				void invalidate([]);
				await readContract(config, balanceOf(ALICE));

				expect(blocksOf(sent.readContract)).toEqual([100n, 105n]);
			});

			it('sends the same call again at that block, though it was answered a moment ago', async () => {
				await readContract(config, balanceOf(ALICE));

				noteMinedBlock(105n);
				await readContract(config, balanceOf(ALICE));
				await readContracts(config, { contracts: [balanceOf(ALICE)] }).catch(() => {});
				sent.getBalance.mockResolvedValue({ value: 9n });
				await getBalance(config, { address: ALICE });
				noteMinedBlock(106n);
				await getBalance(config, { address: ALICE });

				expect(blocksOf(sent.readContract)).toEqual([100n, 105n]);
				// Answered by the single call made at the same block
				expect(sent.readContracts).not.toHaveBeenCalled();
				expect(blocksOf(sent.getBalance)).toEqual([105n, 106n]);
			});
		});

		describe('where the head is pushed', () => {
			it('reads at the head pushed and asks for none, also once the chain is asked anew', async () => {
				chainHeadSeen(200n);

				await readContract(config, balanceOf(ALICE));
				chainMoved();
				await readContract(config, balanceOf(ALICE));

				expect(sent.getBlockNumber).not.toHaveBeenCalled();
				expect(blocksOf(sent.readContract)).toEqual([200n, 200n]);
			});

			it('asks for the head once none has been pushed for a block time', async () => {
				chainHeadSeen(200n);
				sent.getBlockNumber.mockResolvedValue(201n);

				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
				await readContract(config, balanceOf(ALICE));
				expect(sent.getBlockNumber).not.toHaveBeenCalled();

				await vi.advanceTimersByTimeAsync(1);
				await readContract(config, balanceOf(BOB));
				expect(blocksOf(sent.readContract)).toEqual([200n, 201n]);
			});

			it('is the head still while the same block is pushed again', async () => {
				chainHeadSeen(200n);
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
				// A transaction of the app’s was mined in it, and then it is pushed
				noteMinedBlock(201n);
				chainHeadSeen(201n);

				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
				chainMoved();
				await readContract(config, balanceOf(ALICE));

				expect(sent.getBlockNumber).not.toHaveBeenCalled();
				expect(blocksOf(sent.readContract)).toEqual([201n]);
			});

			it('reads at no head pushed that is before a block it read at', async () => {
				noteMinedBlock(300n);
				chainHeadSeen(299n);

				await readContract(config, balanceOf(ALICE));

				expect(blocksOf(sent.readContract)).toEqual([300n]);
			});
		});

		describe('of a node that does not hold the block yet', () => {
			it('asks a single call again, at the same block, until the node holds it', async () => {
				sent.readContract
					.mockRejectedValueOnce(lacking())
					.mockRejectedValueOnce(new Error('wrapped by viem', { cause: lacking() }))
					.mockResolvedValue(5n);

				const answer = readContract(config, balanceOf(ALICE));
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
				sent.getBalance.mockRejectedValueOnce(lacking()).mockResolvedValue({ value: 9n });
				sent.simulateContract.mockRejectedValueOnce(lacking()).mockResolvedValue({ result: 1n });

				const answers = Promise.all([
					readContracts(config, { contracts: [balanceOf(BOB), totalSupply], allowFailure: false }),
					getBalance(config, { address: ALICE }),
					simulateRead(config, { ...balanceOf(BOB), account: BOB } as never)
				]);
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

				expect(await answers).toEqual([[7n, 100n], { value: 9n }, { result: 1n }]);
				for (const send of [sent.readContracts, sent.getBalance, sent.simulateContract])
					expect(blocksOf(send)).toEqual([100n, 100n]);
			});

			it('gives up on a node that never comes to hold it, with what the node said', async () => {
				sent.readContract.mockRejectedValue(lacking());
				sent.readContracts.mockResolvedValue([{ status: 'failure', error: lacking() }]);

				const single = readContract(config, balanceOf(ALICE));
				const batch = readContracts(config, { contracts: [totalSupply] });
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

				const single = readContract(config, balanceOf(ALICE));
				const batch = readContracts(config, { contracts: [totalSupply] });
				single.catch(() => {});
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

				await expect(single).rejects.toThrow('execution reverted');
				await batch;
				expect(sent.readContract).toHaveBeenCalledTimes(1);
				expect(sent.readContracts).toHaveBeenCalledTimes(1);
			});
		});
	});
});
