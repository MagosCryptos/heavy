import { describe, it, expect, beforeEach, vi } from 'vitest';
import { makeDefinition } from '../mocks/flowDefinition.js';
import type { StateMock } from '../mocks/stateMock.js';
import type { TxRequest, TxReviewItem } from '#lib/internals/flows/types.js';

const TX_HASH = ('0x' + '1'.repeat(64)) as `0x${string}`;

let notifyContextChange: () => void;

const request = { flowId: 'openLeverage', account: '0x1234' } as unknown as TxRequest;
const review: TxReviewItem[] = [{ label: 'Debt', value: '32,288.00 BOLD' }];

async function importContext() {
	const { txContext } = await import('#lib/state/transactions/txContext.svelte.js');
	return txContext;
}

/** Start a flow with a review, and wait until it is showing */
async function startReviewed(txContext: Awaited<ReturnType<typeof importContext>>) {
	const execute = vi.fn().mockResolvedValue(TX_HASH);
	const started = txContext.startFlow(
		request,
		makeDefinition([{ id: 's1', label: 'Open', execute }]),
		{ review }
	);
	await vi.waitFor(() => expect(txContext.isReview).toBe(true));
	return { execute, started };
}

describe('txContext review before signing', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		const listeners = new Set<() => void>();
		notifyContextChange = () => listeners.forEach((cb) => cb());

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
						onContextChange: (cb: () => void) => {
							listeners.add(cb);
							return () => listeners.delete(cb);
						}
					}
				}) satisfies StateMock
		);
	});

	it('shows the review and sends nothing until it is confirmed', async () => {
		const txContext = await importContext();
		const { execute, started } = await startReviewed(txContext);

		expect(txContext.isOpen).toBe(true);
		expect(txContext.flow?.review).toEqual(review);
		expect(execute).not.toHaveBeenCalled();

		txContext.confirm();

		expect(await started).toBe(true);
		expect(execute).toHaveBeenCalledTimes(1);
		expect(txContext.flow?.status).toBe('success');
	});

	it('sends nothing when the review is dismissed', async () => {
		const txContext = await importContext();
		const { execute, started } = await startReviewed(txContext);

		txContext.close();

		expect(await started).toBe(false);
		expect(execute).not.toHaveBeenCalled();
		expect(txContext.flow).toBeNull();
	});

	// The review describes the account it was built for
	it('drops the review when the account changes under it', async () => {
		const txContext = await importContext();
		const { execute, started } = await startReviewed(txContext);

		notifyContextChange();

		expect(await started).toBe(false);
		expect(execute).not.toHaveBeenCalled();
		expect(txContext.flow).toBeNull();
	});

	it('runs a flow without a review straight away', async () => {
		const txContext = await importContext();
		const execute = vi.fn().mockResolvedValue(TX_HASH);

		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'Open', execute }]));

		expect(execute).toHaveBeenCalledTimes(1);
		expect(txContext.flow?.status).toBe('success');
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
