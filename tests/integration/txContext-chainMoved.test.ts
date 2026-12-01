import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { StateMock } from '../mocks/stateMock.js';
import type { TxRequest } from '#lib/internals/flows/types.js';

/**
 * A flow acts on the chain as it is: what its steps are built from, and what
 * each step reads as it is sent, is asked of the chain then, not answered by
 * what a page read earlier in the block (the calls are shared: web3state/calls.ts).
 */

const TX_HASH = ('0x' + '1'.repeat(64)) as `0x${string}`;
const request = { flowId: 'stakeLqty', account: '0x1234' } as unknown as TxRequest;

describe('txContext and what the chain answered before the flow', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		vi.doMock('@wagmi/core', () => ({
			waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success' }),
			getTransactionReceipt: vi.fn()
		}));
		vi.doMock('#lib/internals/web3/index.js', () => ({
			noteMinedTransaction: vi.fn(),
			wagmiConfig: {},
			waitForSafeTransaction: vi.fn(),
			isSafeAccount: vi.fn().mockResolvedValue(false),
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
		const { txContext } = await import('#lib/state/transactions/txContext.svelte.js');
		const { shareCalls } = await import('#lib/web3state/calls.js');
		const send = vi.fn(async () => [{ status: 'success' as const, result: 1n }]);
		const readAllowance = () => shareCalls<bigint>([['call', 'lqty', 'allowance']], send)[0]!;
		// A page read it earlier in the block
		await readAllowance();
		const asked: Record<string, number> = {};

		const completed = await txContext.startFlow(request, {
			title: 'Stake',
			getSteps: async () => {
				await readAllowance();
				asked.building = send.mock.calls.length;
				return [
					{
						id: 'approve',
						label: 'Approve',
						execute: async () => {
							await readAllowance();
							asked.approving = send.mock.calls.length;
							return TX_HASH;
						}
					},
					{
						id: 'stake',
						label: 'Stake',
						// The approval has been mined since the last read
						execute: async () => {
							await readAllowance();
							asked.staking = send.mock.calls.length;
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

// The runner is a state object now, and imports its neighbours by path: hand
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
