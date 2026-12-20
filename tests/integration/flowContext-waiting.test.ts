import { describe, it, expect, beforeEach, vi } from 'vitest';
import { makeFlowContext } from '../mocks/flowContext.js';
import { makeRecipe } from '../mocks/recipe.js';
import { settled } from '../mocks/settled.js';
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
// The account has sent ten transactions, and the last `count` of them wait to be mined
const SENT = 10;
let getTransactionCount: ReturnType<
	typeof vi.fn<(config: unknown, asked: { address: string; blockTag: string }) => Promise<number>>
>;
function waiting(count: number) {
	getTransactionCount.mockImplementation(async (_config, { blockTag }) =>
		blockTag === 'pending' ? SENT : SENT - count
	);
}
let everythingRead: ReturnType<typeof vi.fn<() => void>>;
// The recheck the held flow schedules, run by hand
let recheck: (() => void) | null;
let stopRechecking: ReturnType<typeof vi.fn>;

async function importContext() {
	const flowContext = await makeFlowContext();
	// What a value that names a tag registers: only a landing, of which nothing
	// is known, has it read again in these tests
	(await import('#lib/web3state/invalidation.js')).onInvalidate('legacy', everythingRead);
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
	await settled();
}

describe('flowContext with transactions waiting to be mined', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		const listeners = new Set<() => void>();
		notifyContextChange = () => listeners.forEach((cb) => cb());
		getTransactionCount = vi.fn();
		waiting(1);
		everythingRead = vi.fn<() => void>();
		recheck = null;
		stopRechecking = vi.fn();

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: vi
				.fn()
				.mockResolvedValue({ status: 'success', from: ACCOUNT, transactionHash: TX_HASH })
		}));
		vi.doMock('@wagmi/core', () => ({
			getBlockNumber: async () => 1n,
			getBlock: async () => ({
				number: 1n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			getClient: () => undefined,
			getTransactionReceipt: vi.fn(),
			getTransactionCount,
			getTransaction: async () => ({ nonce: SENT })
		}));
		vi.doMock('#lib/internals/web3/index.js', () => ({
			wagmiConfig: { getClient: () => ({}) },
			isSafeAccount: async () => false,
			readSentTransaction: async () => null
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
					}
				}) satisfies StateMock
		);
		vi.doMock('#lib/web3state/poll.js', () => ({
			poll: (tick: () => void) => {
				recheck = tick;
				return stopRechecking;
			}
		}));
	});

	it('holds the flow, and sends nothing, while one is waiting', async () => {
		const flowContext = await importContext();
		const { send } = await startHeld(flowContext);

		expect(getTransactionCount.mock.calls.every(([, asked]) => asked.address === ACCOUNT)).toBe(
			true
		);
		expect(flowContext.isOpen).toBe(true);
		expect(flowContext.flow?.waiting).toBe(1);
		expect(flowContext.flow?.inFlight === true).toBe(false);
		expect(send).not.toHaveBeenCalled();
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

		waiting(0);
		await runRecheck();

		expect(await started).toBe(false);
		expect(send).not.toHaveBeenCalled();
		expect(flowContext.flow?.status).toBe('error');
		expect(flowContext.flow?.spent).toBe(true);
		expect(flowContext.flow?.error).toContain('Start again');
		expect(everythingRead).toHaveBeenCalledTimes(1);
		expect(stopRechecking).toHaveBeenCalled();

		// Retry would send the steps built before it
		await flowContext.retry();
		expect(send).not.toHaveBeenCalled();
	});

	it('keeps holding while some still wait, with their latest count', async () => {
		const flowContext = await importContext();
		const { send } = await startHeld(flowContext);

		// Another is sent, and none of them mined
		getTransactionCount.mockImplementation(async (_config, { blockTag }) =>
			blockTag === 'pending' ? SENT + 1 : SENT - 1
		);
		await runRecheck();

		expect(flowContext.flow?.status === 'held').toBe(true);
		expect(flowContext.flow?.waiting).toBe(2);
		expect(send).not.toHaveBeenCalled();
		expect(everythingRead).not.toHaveBeenCalled();
	});

	it('keeps holding when a recount fails', async () => {
		const flowContext = await importContext();
		await startHeld(flowContext);

		getTransactionCount.mockRejectedValue(new Error('RPC down'));
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		await runRecheck();
		logged.mockRestore();

		expect(flowContext.flow?.status === 'held').toBe(true);
		expect(flowContext.flow?.waiting).toBe(1);
		expect(everythingRead).not.toHaveBeenCalled();
	});

	// Send anyway settles the hold before startFlow resumes
	it('lets a recount that lands after Send anyway change nothing', async () => {
		const flowContext = await importContext();
		const { send, started } = await startHeld(flowContext);

		let land: () => void = () => {};
		const landed = new Promise<number>((resolve) => (land = () => resolve(SENT)));
		getTransactionCount.mockImplementation(() => landed);
		recheck!();
		flowContext.confirm();
		land();

		expect(await started).toBe(true);
		expect(send).toHaveBeenCalledTimes(1);
		expect(flowContext.flow?.status).toBe('success');
		expect(flowContext.flow?.spent).toBe(false);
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
		waiting(0);
		const flowContext = await importContext();
		const send = vi.fn().mockResolvedValue(TX_HASH);

		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Deposit', send }]));

		expect(send).toHaveBeenCalledTimes(1);
		expect(recheck).toBeNull();
	});

	// The count is a warning: a failed one holds nothing back
	it('runs straight away when the count cannot be read', async () => {
		getTransactionCount.mockRejectedValue(new Error('RPC down'));
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const flowContext = await importContext();
		const send = vi.fn().mockResolvedValue(TX_HASH);

		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Deposit', send }]));

		expect(send).toHaveBeenCalledTimes(1);
		expect(logged).toHaveBeenCalled();
		logged.mockRestore();
	});

	it('is in flight from the wallet prompt until the transaction is mined', async () => {
		waiting(0);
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
	it('does not hold the next flow behind the one just mined, whatever a node behind says', async () => {
		waiting(0);
		const flowContext = await importContext();
		const send = vi.fn().mockResolvedValue(TX_HASH);
		const recipe = makeRecipe([{ id: 's1', label: 'Deposit', send }]);
		await flowContext.startFlow(request, recipe);

		// The node holds it as pending, at the nonce it took
		getTransactionCount.mockImplementation(async (_config, { blockTag }) =>
			blockTag === 'pending' ? SENT + 1 : SENT
		);

		expect(await flowContext.startFlow(request, recipe)).toBe(true);
		expect(send).toHaveBeenCalledTimes(2);
	});
});

// The flow settings import the wallet by path: hand them the one this test's
// mock of the barrel holds
beforeEach(() => {
	vi.doMock('#lib/state/account/wallet.svelte.js', async () => ({
		wallet: (await import('#lib/state/index.js')).wallet
	}));
});
