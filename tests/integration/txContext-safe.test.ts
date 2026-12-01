import { describe, it, expect, beforeEach, vi } from 'vitest';
import { makeDefinition } from '../mocks/flowDefinition.js';
import type { StateMock } from '../mocks/stateMock.js';
import type { TxRequest } from '#lib/internals/flows/types.js';

const SAFE_TX_HASH = ('0x' + 'a'.repeat(64)) as `0x${string}`;
const MINED_HASH = ('0x' + '1'.repeat(64)) as `0x${string}`;
const SAFE = '0x5637a7552003411c8953feba6e38951a32ab9c49';
const OTHER_SAFE = '0xddb901e4e9a2e659aa1d6476d5d7a2833e7c3dfa';

const EXECUTION_SUCCESS = '0x442e715f626346e8c54381002da614f62bee8d27386535b2521ec8540898556e';
const EXECUTION_FAILURE = '0x23428b18acfb3ea64b08dc0c1d296ea9c09702c09083ca5272e64d115b687d23';
const PAYMENT = '0x' + '0'.repeat(64);

/** A Safe 1.4.1 execution event: txHash indexed, payment in the data */
function executionLog(topic0: string, safeTxHash: string = SAFE_TX_HASH, address = SAFE) {
	return { address, topics: [topic0, safeTxHash], data: PAYMENT };
}

/** The mined receipt of the Safe executing SAFE_TX_HASH successfully */
const executedReceipt = { status: 'success', logs: [executionLog(EXECUTION_SUCCESS)] };

let mockWaitForReceipt: ReturnType<typeof vi.fn>;
let mockGetReceipt: ReturnType<typeof vi.fn>;
let mockWaitForSafe: ReturnType<typeof vi.fn>;
let mockIsSafeAccount: ReturnType<typeof vi.fn>;
let notifyContextChange: () => void;
let walletMock: NonNullable<StateMock['wallet']>;

const request = { flowId: 'closeTrove', account: SAFE } as unknown as TxRequest;

async function importContext() {
	const { txContext } = await import('#lib/state/transactions/txContext.svelte.js');
	return txContext;
}

/**
 * Start a Safe flow whose proposal never executes, and return the signal the
 * poll was given once the flow is waiting on it
 */
async function startQueuedFlow(txContext: Awaited<ReturnType<typeof importContext>>) {
	mockIsSafeAccount.mockResolvedValue(true);
	mockWaitForSafe.mockImplementation(() => new Promise(() => {}));
	const execute = vi.fn().mockResolvedValue(SAFE_TX_HASH);
	void txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));
	await vi.waitFor(() => expect(mockWaitForSafe).toHaveBeenCalled());
	return mockWaitForSafe.mock.calls[0]![1] as AbortSignal | undefined;
}

describe('txContext Safe/multisig support', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockWaitForReceipt = vi.fn().mockResolvedValue(executedReceipt);
		mockGetReceipt = vi.fn().mockRejectedValue(new Error('receipt not found'));
		mockWaitForSafe = vi.fn().mockResolvedValue(MINED_HASH);
		const listeners = new Set<() => void>();
		notifyContextChange = () => listeners.forEach((cb) => cb());
		mockIsSafeAccount = vi.fn().mockResolvedValue(false);
		walletMock = {
			address: SAFE,
			chainId: 1,
			onContextChange: (cb: () => void) => {
				listeners.add(cb);
				return () => listeners.delete(cb);
			}
		};

		vi.doMock('@wagmi/core', () => ({
			waitForTransactionReceipt: mockWaitForReceipt,
			getTransactionReceipt: mockGetReceipt
		}));
		vi.doMock('#lib/internals/web3/index.js', () => ({
			noteMinedTransaction: vi.fn(),
			wagmiConfig: {},
			waitForSafeTransaction: mockWaitForSafe,
			isSafeAccount: mockIsSafeAccount,
			readWaitingTransactionCount: async () => 0,
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' }
		}));
		vi.doMock('#lib/state/index.js', () => ({ wallet: walletMock }) satisfies StateMock);
	});

	it('EOA: waits on the submitted hash and never resolves a Safe tx (regression)', async () => {
		const txContext = await importContext();
		const execute = vi.fn().mockResolvedValue(MINED_HASH);

		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));

		expect(txContext.flow?.status).toBe('success');
		expect(mockWaitForSafe).not.toHaveBeenCalled();
		expect(mockWaitForReceipt).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ hash: MINED_HASH })
		);
		expect(txContext.flow?.steps[0]!.txHash).toBe(MINED_HASH);
		expect(txContext.flow?.steps[0]!.safeTxHash).toBeUndefined();
	});

	it('Safe: stores safeTxHash, resolves to the mined hash, waits on that', async () => {
		mockIsSafeAccount.mockResolvedValue(true);
		const txContext = await importContext();
		const execute = vi.fn().mockResolvedValue(SAFE_TX_HASH);

		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));

		expect(mockWaitForSafe).toHaveBeenCalledWith(SAFE_TX_HASH, expect.any(AbortSignal));
		expect(mockWaitForReceipt).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ hash: MINED_HASH })
		);
		expect(txContext.flow?.steps[0]!.txHash).toBe(MINED_HASH);
		expect(txContext.flow?.status).toBe('success');
	});

	it('Safe retry with an already-resolved mined hash does not re-poll the Safe service', async () => {
		mockIsSafeAccount.mockResolvedValue(true);
		const txContext = await importContext();
		// First receipt wait fails (after resolution), then succeeds on retry.
		mockWaitForReceipt
			.mockRejectedValueOnce(new Error('timeout'))
			.mockResolvedValue(executedReceipt);
		const execute = vi.fn().mockResolvedValue(SAFE_TX_HASH);

		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));
		expect(txContext.flow?.status).toBe('error');
		expect(mockWaitForSafe).toHaveBeenCalledTimes(1);
		expect(txContext.flow?.steps[0]!.txHash).toBe(MINED_HASH);

		await txContext.retry();
		expect(txContext.flow?.status).toBe('success');
		expect(mockWaitForSafe).toHaveBeenCalledTimes(1); // not re-polled (404-loop guard)
		expect(execute).toHaveBeenCalledTimes(1); // not resubmitted
	});

	// The Safe Transaction Service said it executed, and keeps it
	it('Safe: is not in flight when the receipt wait for its execution fails', async () => {
		mockIsSafeAccount.mockResolvedValue(true);
		const txContext = await importContext();
		mockWaitForReceipt.mockRejectedValueOnce(new Error('timeout'));
		const execute = vi.fn().mockResolvedValue(SAFE_TX_HASH);

		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));

		expect(txContext.flow?.status).toBe('error');
		expect(txContext.flow?.steps[0]!.txHash).toBe(MINED_HASH);
		expect(txContext.inFlight).toBe(false);
	});

	it('resume of an unresolved Safe proposal re-resolves without resubmitting', async () => {
		mockIsSafeAccount.mockResolvedValue(true);
		const txContext = await importContext();
		// Resolution fails the first time, succeeds on resume.
		mockWaitForSafe.mockRejectedValueOnce(new Error('service down')).mockResolvedValue(MINED_HASH);
		const execute = vi.fn().mockResolvedValue(SAFE_TX_HASH);

		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));
		expect(txContext.flow?.status).toBe('error');
		expect(txContext.flow?.steps[0]!.safeTxHash).toBe(SAFE_TX_HASH);
		expect(txContext.flow?.steps[0]!.txHash).toBeUndefined();
		expect(execute).toHaveBeenCalledTimes(1);

		await txContext.retry();
		expect(txContext.flow?.status).toBe('success');
		expect(execute).toHaveBeenCalledTimes(1); // NOT resubmitted (double-propose guard)
		expect(mockWaitForSafe).toHaveBeenCalledTimes(2); // re-resolved
		expect(txContext.flow?.steps[0]!.txHash).toBe(MINED_HASH);
	});

	// A Safe user waiting on co-signers was stuck until a reload, and the
	// poll outlived any dismissal
	it('a queued Safe proposal can be dismissed, which stops the poll', async () => {
		const txContext = await importContext();
		const signal = await startQueuedFlow(txContext);

		expect(txContext.isSafeQueued).toBe(true);
		expect(signal?.aborted).toBe(false);

		txContext.dismiss();

		expect(signal?.aborted).toBe(true);
		expect(txContext.flow).toBeNull();
	});

	// The flow that replaced it may wait on its review for as long as its
	// user likes, and nothing would have stopped the first one's poll
	it('a flow started over a queued Safe proposal stops its poll, before it is confirmed', async () => {
		const txContext = await importContext();
		const signal = await startQueuedFlow(txContext);

		void txContext.startFlow(
			request,
			makeDefinition([{ id: 's2', label: 'S2', execute: vi.fn() }]),
			{ review: [{ label: 'Debt', value: '1' }] }
		);
		await vi.waitFor(() => expect(txContext.isReview).toBe(true));

		expect(signal?.aborted).toBe(true);
	});

	it('a wallet change stops the poll of a queued Safe proposal', async () => {
		const txContext = await importContext();
		const signal = await startQueuedFlow(txContext);

		notifyContextChange();

		expect(signal?.aborted).toBe(true);
		expect(txContext.flow?.status).toBe('error');
		// Kept, so a retry from the same Safe resumes the poll instead of proposing again
		expect(txContext.flow?.steps[0]!.safeTxHash).toBe(SAFE_TX_HASH);
	});

	it("asks whether the request's account is a Safe, once, when the flow starts", async () => {
		mockIsSafeAccount.mockResolvedValue(true);
		// The wallet has moved on to another account by the time the flow starts
		walletMock.address = OTHER_SAFE;
		const txContext = await importContext();
		const execute = vi.fn().mockResolvedValue(SAFE_TX_HASH);

		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));

		expect(mockIsSafeAccount).toHaveBeenCalledTimes(1);
		expect(mockIsSafeAccount).toHaveBeenCalledWith(SAFE);
		expect(txContext.flow?.viaSafe).toBe(true);
		expect(txContext.flow?.safe).toBe(SAFE);
	});

	// A failed detection used to count as an ordinary wallet: the Safe's
	// proposal hash was waited on as a transaction, and Retry proposed the
	// same transaction again
	it("refuses to start when it can't tell whether the account is a Safe", async () => {
		const failure = new Error(
			"Couldn't check whether this account is a Safe, so nothing was sent. Check your connection and try again."
		);
		mockIsSafeAccount.mockRejectedValue(failure);
		const txContext = await importContext();
		const execute = vi.fn().mockResolvedValue(SAFE_TX_HASH);

		await expect(
			txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]))
		).rejects.toBe(failure);

		expect(execute).not.toHaveBeenCalled();
		expect(txContext.flow).toBeNull();
		expect(txContext.isOpen).toBe(false);
	});

	// The Transaction Service's answer used to be trusted as is: any
	// successful transaction it named completed the step, and so did an
	// execution in which the call inside the Safe failed
	describe('checking the execution on chain', () => {
		it('accepts a Safe 1.3.0 event, with the hash in the data', async () => {
			mockIsSafeAccount.mockResolvedValue(true);
			mockWaitForReceipt.mockResolvedValue({
				status: 'success',
				logs: [
					{ address: SAFE, topics: [EXECUTION_SUCCESS], data: SAFE_TX_HASH + PAYMENT.slice(2) }
				]
			});
			const txContext = await importContext();
			const execute = vi.fn().mockResolvedValue(SAFE_TX_HASH);

			await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));

			expect(txContext.flow?.status).toBe('success');
		});

		it.each([
			['no execution event', []],
			['another Safe transaction', [executionLog(EXECUTION_SUCCESS, '0x' + 'b'.repeat(64))]],
			[
				'the same hash from another Safe',
				[executionLog(EXECUTION_SUCCESS, SAFE_TX_HASH, OTHER_SAFE)]
			]
		])(
			'refuses a mined hash with %s, and resolves the proposal again on retry',
			async (_case, logs) => {
				mockIsSafeAccount.mockResolvedValue(true);
				mockWaitForReceipt.mockResolvedValueOnce({ status: 'success', logs });
				const txContext = await importContext();
				const execute = vi.fn().mockResolvedValue(SAFE_TX_HASH);

				await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));

				expect(txContext.flow?.status).toBe('error');
				expect(txContext.flow?.steps[0]!.error?.message).toBe(
					"The Safe Transaction Service reported a transaction that didn't execute this one from your Safe."
				);
				expect(txContext.flow?.steps[0]!.txHash).toBeUndefined();
				expect(txContext.flow?.steps[0]!.safeTxHash).toBe(SAFE_TX_HASH);

				await txContext.retry();
				expect(txContext.flow?.status).toBe('success');
				expect(execute).toHaveBeenCalledTimes(1); // never proposed twice
				expect(mockWaitForSafe).toHaveBeenCalledTimes(2);
			}
		);

		it('fails a step whose call failed inside the Safe, and proposes it again on retry', async () => {
			mockIsSafeAccount.mockResolvedValue(true);
			mockWaitForReceipt.mockResolvedValueOnce({
				status: 'success',
				logs: [executionLog(EXECUTION_FAILURE)]
			});
			const txContext = await importContext();
			const execute = vi.fn().mockResolvedValue(SAFE_TX_HASH);

			await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));

			expect(txContext.flow?.status).toBe('error');
			expect(txContext.flow?.steps[0]!.error?.message).toBe(
				'Your Safe executed this transaction, but the call inside it failed.'
			);
			expect(txContext.flow?.steps[0]!.safeTxHash).toBeUndefined();

			await txContext.retry();
			expect(execute).toHaveBeenCalledTimes(2);
			expect(txContext.flow?.status).toBe('success');
		});

		it('checks the event on retry of an already-mined step too', async () => {
			mockIsSafeAccount.mockResolvedValue(true);
			// The first receipt wait times out; on retry the stored hash has mined,
			// but not as this Safe transaction
			mockWaitForReceipt.mockRejectedValueOnce(new Error('timeout'));
			const txContext = await importContext();
			const execute = vi.fn().mockResolvedValue(SAFE_TX_HASH);

			await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));
			expect(txContext.flow?.steps[0]!.txHash).toBe(MINED_HASH);

			mockGetReceipt.mockResolvedValueOnce({ status: 'success', logs: [] });
			mockWaitForReceipt.mockResolvedValueOnce({ status: 'success', logs: [] });
			await txContext.retry();

			expect(txContext.flow?.status).toBe('error');
			expect(txContext.flow?.steps[0]!.error?.message).toMatch(/didn't execute this one/);
			expect(execute).toHaveBeenCalledTimes(1);
		});

		it('leaves EOA receipts alone', async () => {
			const txContext = await importContext();
			mockWaitForReceipt.mockResolvedValue({ status: 'success', logs: [] });
			const execute = vi.fn().mockResolvedValue(MINED_HASH);

			await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));

			expect(txContext.flow?.status).toBe('success');
		});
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
