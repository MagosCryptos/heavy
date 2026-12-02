import { describe, it, expect, beforeEach, vi } from 'vitest';
import { makeFlowContext } from '../mocks/flowContext.js';
import type { StateMock } from '../mocks/stateMock.js';
import type { TxRequest } from '#lib/internals/recipes/types.js';

/**
 * A flow acts on the chain as it is: what its steps are built from, and what
 * each step reads as it is sent, is asked of the chain then, not answered by
 * what a page read earlier in the block (the calls are shared: web3state/calls.ts).
 */

const TX_HASH = ('0x' + '1'.repeat(64)) as `0x${string}`;
const request = { recipeId: 'stakeLqty', account: '0x1234' } as unknown as TxRequest;

describe('flowContext and what the chain answered before the flow', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success' })
		}));
		vi.doMock('@wagmi/core', () => ({
			getBlockNumber: async () => 1n,
			getBlock: async () => ({
				number: 1n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			getClient: () => undefined,
			getTransactionReceipt: vi.fn()
		}));
		vi.doMock('#lib/internals/web3/index.js', () => ({
			noteMinedTransaction: vi.fn(),
			wagmiConfig: { getClient: () => ({}) },
			waitForSafeTransaction: vi.fn(),
			isSafeAccount: vi.fn().mockResolvedValue(false),
			readSentTransaction: async () => null,
			readWaitingTransactionCount: async () => 0,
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
		const { shareCalls } = await import('#lib/web3state/calls.js');
		const ask = vi.fn(async () => [{ status: 'success' as const, result: 1n }]);
		const readAllowance = () => shareCalls<bigint>([['call', 'lqty', 'allowance']], ask)[0]!;
		// A page read it earlier in the block
		await readAllowance();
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

// The flow context imports the wallet by path: hand
// it the wallet and the banner's count this test's mock of the barrel holds
beforeEach(() => {
	vi.doMock('#lib/state/account/wallet.svelte.js', async () => ({
		wallet: (await import('#lib/state/index.js')).wallet
	}));
	vi.doMock('#lib/state/account/waitingTransactions.svelte.js', async () => {
		const state = (await import('#lib/state/index.js')) as { waitingTransactions?: unknown };
		return {
			waitingTransactions: 'waitingTransactions' in state ? state.waitingTransactions : undefined
		};
	});
});
