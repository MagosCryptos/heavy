import { describe, it, expect, beforeEach, vi } from 'vitest';
import { makeFlowContext } from '../mocks/flowContext.js';
import { makeRecipe } from '../mocks/recipe.js';
import type { StateMock } from '../mocks/stateMock.js';
import type { TxRequest } from '#lib/internals/recipes/types.js';

/**
 * A run superseded at an await (the modal dismissed, the wallet changed) must
 * not act on what the await returns: not submit a step, not poll for a
 * receipt, not overwrite the reason it was stopped. Each test supersedes the
 * run while one await is pending, lets that await settle the way that would
 * make the run act, and checks that it did not (backlog N44; written before
 * executeSteps was split up).
 */

const HASH = ('0x' + 'a'.repeat(64)) as `0x${string}`;
const SAFE_TX_HASH = ('0x' + 'b'.repeat(64)) as `0x${string}`;
const MINED_HASH = ('0x' + 'c'.repeat(64)) as `0x${string}`;
const ACCOUNT = '0x5637a7552003411c8953feba6e38951a32ab9c49';

let mockWaitForReceipt: ReturnType<typeof vi.fn>;
let mockGetReceipt: ReturnType<typeof vi.fn>;
let mockWaitForSafe: ReturnType<typeof vi.fn>;
let mockIsSafeAccount: ReturnType<typeof vi.fn>;
let notifyContextChange: () => void;

const request = { recipeId: 'closeTrove', account: ACCOUNT } as unknown as TxRequest;

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function importContext() {
	const flowContext = await makeFlowContext();
	return flowContext;
}

describe('flowContext: a superseded run', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockWaitForReceipt = vi.fn().mockResolvedValue({ status: 'success', logs: [] });
		mockGetReceipt = vi.fn().mockRejectedValue(new Error('receipt not found'));
		mockWaitForSafe = vi.fn().mockResolvedValue(MINED_HASH);
		mockIsSafeAccount = vi.fn().mockResolvedValue(false);
		const listeners = new Set<() => void>();
		notifyContextChange = () => listeners.forEach((cb) => cb());
		const wallet = {
			address: ACCOUNT,
			chainId: 1,
			onContextChange: (cb: () => void) => {
				listeners.add(cb);
				return () => listeners.delete(cb);
			}
		} satisfies StateMock['wallet'];

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: mockWaitForReceipt
		}));
		vi.doMock('@wagmi/core', () => ({
			getTransactionReceipt: mockGetReceipt,
			getBlockNumber: vi.fn().mockResolvedValue(0n)
		}));
		vi.doMock('#lib/internals/web3/index.js', () => ({
			wagmiConfig: { getClient: () => ({}) },
			waitForSafeTransaction: mockWaitForSafe,
			isSafeAccount: mockIsSafeAccount,
			readSentTransaction: async () => null,
			readWaitingTransactionCount: async () => 0,
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' }
		}));
		vi.doMock('#lib/state/index.js', () => ({ wallet }) satisfies StateMock);
	});

	/** A flow whose one step is submitted, then fails to confirm: its hash stays stored */
	async function failedWithStoredHash(flowContext: Awaited<ReturnType<typeof importContext>>) {
		const send = vi.fn().mockResolvedValue(HASH);
		mockWaitForReceipt.mockRejectedValueOnce(new Error('timeout waiting for receipt'));
		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'S1', send }]));
		expect(flowContext.flow?.status).toBe('error');
		expect(flowContext.flow?.steps[0]!.hash).toBe(HASH);
		return send;
	}

	describe('while it reads the receipt of a stored hash', () => {
		it('does not resubmit the step it finds reverted, once the modal is dismissed', async () => {
			const flowContext = await importContext();
			const send = await failedWithStoredHash(flowContext);
			const receipt = deferred<{ status: string; logs: [] }>();
			mockGetReceipt.mockReturnValueOnce(receipt.promise);

			const retrying = flowContext.retry();
			await vi.waitFor(() => expect(mockGetReceipt).toHaveBeenCalledTimes(1));
			flowContext.dismiss();
			receipt.resolve({ status: 'reverted', logs: [] });
			await retrying;
			await settle();

			expect(send).toHaveBeenCalledTimes(1);
			expect(flowContext.flow).toBeNull();
		});

		it('does not resubmit it after the wallet changed, and keeps the reason it stopped', async () => {
			const flowContext = await importContext();
			const send = await failedWithStoredHash(flowContext);
			const receipt = deferred<{ status: string; logs: [] }>();
			mockGetReceipt.mockReturnValueOnce(receipt.promise);

			const retrying = flowContext.retry();
			await vi.waitFor(() => expect(mockGetReceipt).toHaveBeenCalledTimes(1));
			notifyContextChange();
			const stopped = flowContext.flow?.error;
			expect(stopped).toContain('Account or network changed');
			receipt.resolve({ status: 'reverted', logs: [] });
			await retrying;
			await settle();

			expect(send).toHaveBeenCalledTimes(1);
			expect(flowContext.flow?.error).toBe(stopped);
			expect(flowContext.flow?.steps[0]!.error?.name).toBe('ContextChanged');
		});
	});

	describe('while it waits for a Safe proposal to execute', () => {
		it('does not go on to wait for a receipt once dismissed', async () => {
			mockIsSafeAccount.mockResolvedValue(true);
			const proposal = deferred<`0x${string}`>();
			mockWaitForSafe.mockReturnValueOnce(proposal.promise);
			const flowContext = await importContext();
			const send = vi.fn().mockResolvedValue(SAFE_TX_HASH);

			const starting = flowContext.startFlow(
				request,
				makeRecipe([{ id: 's1', label: 'S1', send }])
			);
			await vi.waitFor(() => expect(mockWaitForSafe).toHaveBeenCalledTimes(1));
			flowContext.dismiss();
			proposal.resolve(MINED_HASH);
			await starting;
			await settle();

			expect(mockWaitForReceipt).not.toHaveBeenCalled();
			expect(flowContext.flow).toBeNull();
		});
	});

	describe('while it waits for the transaction to mine', () => {
		it('does not mark the step done after the wallet changed', async () => {
			const flowContext = await importContext();
			const mined = deferred<{ status: string; logs: []; blockNumber: bigint }>();
			mockWaitForReceipt.mockReturnValueOnce(mined.promise);
			const send = vi.fn().mockResolvedValue(HASH);

			const starting = flowContext.startFlow(
				request,
				makeRecipe([{ id: 's1', label: 'S1', send }])
			);
			await vi.waitFor(() => expect(mockWaitForReceipt).toHaveBeenCalledTimes(1));
			notifyContextChange();
			const stopped = flowContext.flow?.error;
			// What it sent may still be waiting to be mined: leaving asks first
			expect(flowContext.flow?.inFlight === true).toBe(true);
			mined.resolve({ status: 'success', logs: [], blockNumber: 1n });
			await starting;
			await settle();

			// The flow shows why it stopped; the transaction's success is not its outcome
			expect(flowContext.flow?.status).toBe('error');
			expect(flowContext.flow?.error).toBe(stopped);
			expect(flowContext.flow?.steps[0]!.status).toBe('error');
			expect(flowContext.flow?.steps[0]!.error?.name).toBe('ContextChanged');
		});
	});

	describe('while a step is being submitted', () => {
		it('leaves the reason the wallet change gave, when the step then fails', async () => {
			const flowContext = await importContext();
			const submit = deferred<`0x${string}`>();
			const send = vi.fn().mockReturnValue(submit.promise);

			const starting = flowContext.startFlow(
				request,
				makeRecipe([{ id: 's1', label: 'S1', send }])
			);
			await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
			notifyContextChange();
			const stopped = flowContext.flow?.error;
			expect(stopped).toContain('Account or network changed');
			// Nothing was sent that it knows of
			expect(flowContext.flow?.inFlight === true).toBe(false);
			submit.reject(new Error('user rejected'));
			await starting;
			await settle();

			expect(flowContext.flow?.error).toBe(stopped);
			expect(flowContext.flow?.steps[0]!.error?.name).toBe('ContextChanged');
		});

		it('keeps the hash it came back with after the wallet changed, as a step that may still be mined', async () => {
			const flowContext = await importContext();
			const submit = deferred<`0x${string}`>();
			const send = vi.fn().mockReturnValue(submit.promise);
			const mined = deferred<{ status: string; logs: []; blockNumber: bigint }>();
			mockWaitForReceipt.mockReturnValue(mined.promise);

			const starting = flowContext.startFlow(
				request,
				makeRecipe([{ id: 's1', label: 'S1', send }])
			);
			await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
			notifyContextChange();
			submit.resolve(HASH);
			await starting;
			await settle();

			// The transaction is on its way: forgetting it would let a retry send
			// another, and letting go of the flow now loses track of it
			expect(flowContext.flow?.steps[0]!.hash).toBe(HASH);
			expect(flowContext.flow?.steps[0]!.unmined).toBe(true);
			expect(flowContext.flow?.inFlight).toBe(true);
			expect(flowContext.flow?.status).toBe('error');

			// Mined: nothing is in flight any more, and the flow stays as it failed
			mined.resolve({ status: 'success', logs: [], blockNumber: 1n });
			await vi.waitFor(() => expect(flowContext.flow?.inFlight).toBe(false));
			expect(flowContext.flow?.status).toBe('error');
			expect(send).toHaveBeenCalledTimes(1);
		});

		it('puts nothing on screen for a flow the wallet changed under while it was built', async () => {
			const flowContext = await importContext();
			const safe = deferred<boolean>();
			mockIsSafeAccount.mockReturnValueOnce(safe.promise);
			const send = vi.fn().mockResolvedValue(HASH);

			const starting = flowContext.startFlow(
				request,
				makeRecipe([{ id: 's1', label: 'S1', send }])
			);
			await vi.waitFor(() => expect(mockIsSafeAccount).toHaveBeenCalled());
			notifyContextChange();
			safe.resolve(false);

			expect(await starting).toBe(false);
			expect(flowContext.flow).toBeNull();
			expect(flowContext.isOpen).toBe(false);
			expect(send).not.toHaveBeenCalled();
		});

		it('names a failure that is not an Error "Error"', async () => {
			const flowContext = await importContext();
			const send = vi.fn().mockRejectedValue('rejected as a string');

			await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'S1', send }]));

			expect(flowContext.flow?.status).toBe('error');
			expect(flowContext.flow?.steps[0]!.error?.name).toBe('Error');
		});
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
