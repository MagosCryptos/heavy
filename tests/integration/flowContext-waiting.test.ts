import { describe, it, expect, beforeEach, vi } from 'vitest';
import { makeFlowContext } from '../mocks/flowContext.js';
import { makeRecipe } from '../mocks/recipe.js';
import type { StateMock } from '../mocks/stateMock.js';
import type { TxRequest, TxReviewItem } from '#lib/internals/recipes/types.js';

/**
 * A flow started while the account has transactions waiting to be mined is
 * held: a new one would queue behind them, and if one of them is the same
 * action, both would go through. The app keeps no record of what it sent, so
 * the count is all it has.
 */

const TX_HASH = ('0x' + '1'.repeat(64)) as `0x${string}`;
const ACCOUNT = '0x1234';

const request = { recipeId: 'earnDeposit', account: ACCOUNT } as unknown as TxRequest;
const review: TxReviewItem[] = [{ label: 'Deposit', value: '1,000.00 BOLD' }];

let notifyContextChange: () => void;
let readWaitingTransactionCount: ReturnType<typeof vi.fn<(account: string) => Promise<number>>>;
let invalidate: ReturnType<typeof vi.fn>;
let noteMinedTransaction: ReturnType<typeof vi.fn>;
let isSafeAccount: ReturnType<typeof vi.fn>;
let waitForSafeTransaction: ReturnType<typeof vi.fn>;
let bannerCount: ReturnType<typeof vi.fn>;
const SENDER = '0x1234567890123456789012345678901234567890';
// The recheck the held flow schedules, run by hand
let recheck: (() => void) | null;
let stopRechecking: ReturnType<typeof vi.fn>;

async function importContext() {
	const flowContext = await makeFlowContext();
	return flowContext;
}

/** Start a flow and wait until it is held */
async function startHeld(
	flowContext: Awaited<ReturnType<typeof importContext>>,
	options: { review?: TxReviewItem[] } = {}
) {
	const send = vi.fn().mockResolvedValue(TX_HASH);
	const started = flowContext.startFlow(
		request,
		makeRecipe([{ id: 's1', label: 'Deposit', send }]),
		options
	);
	await vi.waitFor(() => expect(flowContext.flow?.status === 'held').toBe(true));
	return { send, started };
}

/** Run one recheck, and let its count land */
async function runRecheck() {
	expect(recheck).not.toBeNull();
	recheck!();
	await vi.waitFor(() =>
		expect(readWaitingTransactionCount.mock.results.at(-1)?.type).not.toBe('incomplete')
	);
	// The count's promise settles, then the recheck acts on it
	await Promise.resolve();
	await Promise.resolve();
}

describe('flowContext with transactions waiting to be mined', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		const listeners = new Set<() => void>();
		notifyContextChange = () => listeners.forEach((cb) => cb());
		readWaitingTransactionCount = vi.fn<(account: string) => Promise<number>>();
		readWaitingTransactionCount.mockResolvedValue(1);
		invalidate = vi.fn().mockResolvedValue(undefined);
		noteMinedTransaction = vi.fn();
		isSafeAccount = vi.fn().mockResolvedValue(false);
		waitForSafeTransaction = vi.fn();
		bannerCount = vi.fn();
		recheck = null;
		stopRechecking = vi.fn();

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: vi
				.fn()
				.mockResolvedValue({ status: 'success', from: SENDER, transactionHash: TX_HASH })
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
			noteMinedTransaction,
			wagmiConfig: { getClient: () => ({}) },
			waitForSafeTransaction,
			isSafeAccount,
			readSentTransaction: async () => null,
			readWaitingTransactionCount
		}));
		vi.doMock(
			'#lib/state/index.js',
			() =>
				({
					wallet: {
						address: ACCOUNT,
						chainId: 1,
						onContextChange: (cb: () => void) => {
							listeners.add(cb);
							return () => listeners.delete(cb);
						}
					},
					waitingTransactions: { refresh: bannerCount }
				}) satisfies StateMock
		);
		vi.doMock('#lib/web3state/poll.js', () => ({
			poll: (tick: () => void) => {
				recheck = tick;
				return stopRechecking;
			}
		}));
		vi.doMock('#lib/web3state/invalidation.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/web3state/invalidation.js')>()),
			invalidate
		}));
	});

	it('holds the flow, and sends nothing, while one is waiting', async () => {
		const flowContext = await importContext();
		const { send } = await startHeld(flowContext);

		expect(readWaitingTransactionCount).toHaveBeenCalledWith(ACCOUNT);
		expect(flowContext.isOpen).toBe(true);
		expect(flowContext.flow?.waiting).toBe(1);
		expect(flowContext.flow?.inFlight === true).toBe(false);
		expect(send).not.toHaveBeenCalled();
	});

	// It counted when the account connected, maybe before they were sent, so
	// once the flow was cancelled nothing on the page said they were waiting
	it('has the banner count them again', async () => {
		const flowContext = await importContext();
		expect(bannerCount).not.toHaveBeenCalled();

		await startHeld(flowContext);

		expect(bannerCount).toHaveBeenCalledTimes(1);
	});

	it('leaves the banner alone when nothing is waiting', async () => {
		readWaitingTransactionCount.mockResolvedValue(0);
		const flowContext = await importContext();
		const send = vi.fn().mockResolvedValue(TX_HASH);

		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Deposit', send }]));

		expect(bannerCount).not.toHaveBeenCalled();
	});

	it('sends anyway on confirm, and stops rechecking', async () => {
		const flowContext = await importContext();
		const { send, started } = await startHeld(flowContext);

		flowContext.confirm();

		expect(await started).toBe(true);
		expect(send).toHaveBeenCalledTimes(1);
		expect(flowContext.flow?.status).toBe('success');
		expect(stopRechecking).toHaveBeenCalled();
	});

	it('goes on to the review after Send anyway, and sends on its Confirm', async () => {
		const flowContext = await importContext();
		const { send, started } = await startHeld(flowContext, { review });

		flowContext.confirm();
		await vi.waitFor(() => expect(flowContext.flow?.status === 'review').toBe(true));
		expect(send).not.toHaveBeenCalled();

		flowContext.confirm();

		expect(await started).toBe(true);
		expect(send).toHaveBeenCalledTimes(1);
	});

	// Its steps were built before what the waiting transaction changed
	it('ends with Start again when the waiting transaction lands first, and refreshes everything', async () => {
		const flowContext = await importContext();
		const { send, started } = await startHeld(flowContext);

		readWaitingTransactionCount.mockResolvedValue(0);
		await runRecheck();

		expect(await started).toBe(false);
		expect(send).not.toHaveBeenCalled();
		expect(flowContext.flow?.status).toBe('error');
		expect(flowContext.flow?.spent).toBe(true);
		expect(flowContext.flow?.error).toContain('Start again');
		expect(invalidate).toHaveBeenCalledWith();
		expect(stopRechecking).toHaveBeenCalled();

		// Retry would send the steps built before it
		await flowContext.retry();
		expect(send).not.toHaveBeenCalled();
	});

	it('keeps holding while some still wait, with their latest count', async () => {
		const flowContext = await importContext();
		const { send } = await startHeld(flowContext);

		readWaitingTransactionCount.mockResolvedValue(2);
		await runRecheck();

		expect(flowContext.flow?.status === 'held').toBe(true);
		expect(flowContext.flow?.waiting).toBe(2);
		expect(send).not.toHaveBeenCalled();
		expect(invalidate).not.toHaveBeenCalled();
	});

	it('keeps holding when a recount fails', async () => {
		const flowContext = await importContext();
		await startHeld(flowContext);

		readWaitingTransactionCount.mockRejectedValue(new Error('RPC down'));
		await runRecheck();

		expect(flowContext.flow?.status === 'held').toBe(true);
		expect(flowContext.flow?.waiting).toBe(1);
		expect(invalidate).not.toHaveBeenCalled();
	});

	// Send anyway settles the hold before startFlow resumes
	it('lets a recount that lands after Send anyway change nothing', async () => {
		const flowContext = await importContext();
		const { send, started } = await startHeld(flowContext);

		let land: (count: number) => void = () => {};
		readWaitingTransactionCount.mockReturnValue(new Promise<number>((resolve) => (land = resolve)));
		recheck!();
		flowContext.confirm();
		land(0);

		expect(await started).toBe(true);
		expect(send).toHaveBeenCalledTimes(1);
		expect(flowContext.flow?.status).toBe('success');
		expect(flowContext.flow?.spent).toBe(false);
		expect(invalidate).not.toHaveBeenCalledWith();
	});

	it('sends nothing, and stops rechecking, when the held flow is cancelled', async () => {
		const flowContext = await importContext();
		const { send, started } = await startHeld(flowContext);

		flowContext.close();

		expect(await started).toBe(false);
		expect(send).not.toHaveBeenCalled();
		expect(flowContext.flow).toBeNull();
		expect(stopRechecking).toHaveBeenCalled();
	});

	// The transactions it was held behind are the old account's
	it('drops the held flow when the account changes', async () => {
		const flowContext = await importContext();
		const { send, started } = await startHeld(flowContext);

		notifyContextChange();

		expect(await started).toBe(false);
		expect(send).not.toHaveBeenCalled();
		expect(flowContext.flow).toBeNull();
	});

	it('runs straight away when nothing is waiting', async () => {
		readWaitingTransactionCount.mockResolvedValue(0);
		const flowContext = await importContext();
		const send = vi.fn().mockResolvedValue(TX_HASH);

		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Deposit', send }]));

		expect(send).toHaveBeenCalledTimes(1);
		expect(recheck).toBeNull();
	});

	// The count is a warning: a failed one holds nothing back
	it('runs straight away when the count cannot be read', async () => {
		readWaitingTransactionCount.mockRejectedValue(new Error('RPC down'));
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const flowContext = await importContext();
		const send = vi.fn().mockResolvedValue(TX_HASH);

		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Deposit', send }]));

		expect(send).toHaveBeenCalledTimes(1);
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});

	it('is in flight from the wallet prompt until the transaction is mined', async () => {
		readWaitingTransactionCount.mockResolvedValue(0);
		const flowContext = await importContext();
		let answer: (hash: `0x${string}`) => void = () => {};
		const send = vi.fn(() => new Promise<`0x${string}`>((resolve) => (answer = resolve)));

		const started = flowContext.startFlow(
			request,
			makeRecipe([{ id: 's1', label: 'Deposit', send }])
		);
		await vi.waitFor(() => expect(send).toHaveBeenCalled());
		expect(flowContext.flow?.inFlight === true).toBe(true);

		answer(TX_HASH);
		await started;
		expect(flowContext.flow?.inFlight === true).toBe(false);
	});

	// The flow after it was held behind it by a node a block behind, which
	// still held it as pending
	it("notes each step's mined transaction for the next count", async () => {
		readWaitingTransactionCount.mockResolvedValue(0);
		const flowContext = await importContext();
		const send = vi.fn().mockResolvedValue(TX_HASH);

		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Deposit', send }]));

		expect(noteMinedTransaction).toHaveBeenCalledWith(SENDER, TX_HASH);
	});

	// A Safe's transaction is sent by one of its owners, from the owner's nonce
	it('notes nothing for a Safe', async () => {
		readWaitingTransactionCount.mockResolvedValue(0);
		isSafeAccount.mockResolvedValue(true);
		// The proposal executed, in an owner's transaction
		waitForSafeTransaction.mockResolvedValue(TX_HASH);
		const flowContext = await importContext();
		const send = vi.fn().mockResolvedValue(TX_HASH);

		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Deposit', send }]));

		expect(flowContext.flow?.deferred).toBe(true);
		expect(waitForSafeTransaction).toHaveBeenCalled();
		expect(noteMinedTransaction).not.toHaveBeenCalled();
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
