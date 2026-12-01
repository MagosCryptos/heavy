import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Config } from '@wagmi/core';
import { erc20Abi } from 'viem';

const sent = vi.hoisted(() => ({
	readContract: vi.fn(),
	readContracts: vi.fn(),
	getBalance: vi.fn(),
	simulateContract: vi.fn()
}));

vi.mock('@wagmi/core', () => sent);

import { getBalance, readContract, readContracts, simulateRead } from '#lib/web3state/chain.js';
import { config as settings, configure } from '#lib/web3state/config.js';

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
		expect(sent.readContract).toHaveBeenCalledWith(config, { ...balanceOf(ALICE), chainId: 1 });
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
		expect(sent.simulateContract).toHaveBeenCalledWith(config, { ...fetchPrice, chainId: 1 });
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
});
