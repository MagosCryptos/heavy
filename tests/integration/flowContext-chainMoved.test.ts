import { describe, it, expect, beforeEach, vi } from 'vitest';
import { erc20Abi } from 'viem';
import { makeFlowContext } from '../mocks/flowContext.js';
import type { StateMock } from '../mocks/stateMock.js';
import type { TxRequest } from '#lib/internals/recipes/types.js';

/**
 * A flow acts on the chain as it is: what its steps are built from, and what
 * each step reads as it is sent, is asked of the chain then, not answered by
 * what a page read earlier in the block (the layer answers a call made again
 * within a block by what it read).
 */

const TX_HASH = ('0x' + '1'.repeat(64)) as `0x${string}`;
const request = { recipeId: 'stakeLqty', account: '0x1234' } as unknown as TxRequest;
const LQTY = '0x00000000000000000000000000000000000000aa';
const OWNER = '0x0000000000000000000000000000000000001234';
const SPENDER = '0x00000000000000000000000000000000000000bb';
// The chain, asked for the allowance: each time the layer sends the call
const ask = vi.fn(async () => 1n);

describe('flowContext and what the chain answered before the flow', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success' })
		}));
		vi.doMock('@wagmi/core', () => ({
			// None of the account's transactions waits to be mined
			getTransactionCount: async () => 0,
			getBlockNumber: async () => 1n,
			getBlock: async () => ({
				number: 1n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			getClient: () => undefined,
			getTransactionReceipt: vi.fn(),
			readContract: ask
		}));
		vi.doMock('#lib/internals/web3/index.js', () => ({
			wagmiConfig: { chains: [], getClient: () => ({}) },
			waitForSafeTransaction: vi.fn(),
			isSafeAccount: vi.fn().mockResolvedValue(false),
			readSentTransaction: async () => null,
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' }
		}));
		vi.doMock(
			'#lib/state/index.js',
			() =>
				({
					wallet: {
						address: '0x1234',
						chainId: 1,
						onContextChange: () => () => {}
					}
				}) satisfies StateMock
		);
	});

	it('asks anew for what the steps are built from, and for what each step reads as it is sent', async () => {
		const flowContext = await makeFlowContext();
		const { readContract } = await import('#lib/web3state/index.js');
		const readAllowance = () =>
			readContract({
				address: LQTY,
				abi: erc20Abi,
				functionName: 'allowance',
				args: [OWNER, SPENDER]
			});
		// A page read it earlier in the block, and a second ask was answered by that
		await readAllowance();
		await readAllowance();
		expect(ask).toHaveBeenCalledTimes(1);
		const asked: Record<string, number> = {};

		const completed = await flowContext.startFlow(request, {
			title: 'Stake',
			getSteps: async () => {
				await readAllowance();
				asked.building = ask.mock.calls.length;
				return [
					{
						id: 'approve',
						label: 'Approve',
						send: async () => {
							await readAllowance();
							asked.approving = ask.mock.calls.length;
							return TX_HASH;
						}
					},
					{
						id: 'stake',
						label: 'Stake',
						// The approval has been mined since the last read
						send: async () => {
							await readAllowance();
							asked.staking = ask.mock.calls.length;
							return TX_HASH;
						}
					}
				];
			},
			getSuccessMessage: () => 'done'
		});

		expect(completed).toBe(true);
		expect(asked).toEqual({ building: 2, approving: 3, staking: 4 });
	});
});

// The flow settings import the wallet by path: hand them the one this test's
// mock of the barrel holds
beforeEach(() => {
	vi.doMock('#lib/state/account/wallet.svelte.js', async () => ({
		wallet: (await import('#lib/state/index.js')).wallet
	}));
});
