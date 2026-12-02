import { describe, it, expect, beforeEach, vi } from 'vitest';
import { makeFlowContext } from '../mocks/flowContext.js';
import { makeRecipe } from '../mocks/recipe.js';
import type { StateMock } from '../mocks/stateMock.js';
import type { TxRequest, TxReviewItem } from '#lib/internals/recipes/types.js';

const TX_HASH = ('0x' + '1'.repeat(64)) as `0x${string}`;

let notifyContextChange: () => void;

const request = { recipeId: 'openLeverage', account: '0x1234' } as unknown as TxRequest;
const review: TxReviewItem[] = [{ label: 'Debt', value: '32,288.00 BOLD' }];

async function importContext() {
	const flowContext = await makeFlowContext();
	return flowContext;
}

/** Start a flow with a review, and wait until it is showing */
async function startReviewed(flowContext: Awaited<ReturnType<typeof importContext>>) {
	const send = vi.fn().mockResolvedValue(TX_HASH);
	const started = flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Open', send }]), {
		review
	});
	await vi.waitFor(() => expect(flowContext.flow?.status === 'review').toBe(true));
	return { send, started };
}

describe('flowContext review before signing', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		const listeners = new Set<() => void>();
		notifyContextChange = () => listeners.forEach((cb) => cb());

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
						onContextChange: (cb: () => void) => {
							listeners.add(cb);
							return () => listeners.delete(cb);
						}
					}
				}) satisfies StateMock
		);
	});

	it('shows the review and sends nothing until it is confirmed', async () => {
		const flowContext = await importContext();
		const { send, started } = await startReviewed(flowContext);

		expect(flowContext.isOpen).toBe(true);
		expect(flowContext.review).toEqual(review);
		expect(send).not.toHaveBeenCalled();

		flowContext.confirm();

		expect(await started).toBe(true);
		expect(send).toHaveBeenCalledTimes(1);
		expect(flowContext.flow?.status).toBe('success');
	});

	it('sends nothing when the review is dismissed', async () => {
		const flowContext = await importContext();
		const { send, started } = await startReviewed(flowContext);

		flowContext.close();

		expect(await started).toBe(false);
		expect(send).not.toHaveBeenCalled();
		expect(flowContext.flow).toBeNull();
	});

	// The review describes the account it was built for
	it('drops the review when the account changes under it', async () => {
		const flowContext = await importContext();
		const { send, started } = await startReviewed(flowContext);

		notifyContextChange();

		expect(await started).toBe(false);
		expect(send).not.toHaveBeenCalled();
		expect(flowContext.flow).toBeNull();
	});

	it('runs a flow without a review straight away', async () => {
		const flowContext = await importContext();
		const send = vi.fn().mockResolvedValue(TX_HASH);

		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Open', send }]));

		expect(send).toHaveBeenCalledTimes(1);
		expect(flowContext.flow?.status).toBe('success');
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
