import { describe, it, expect, beforeEach, vi } from 'vitest';
import { makeDefinition } from '../mocks/flowDefinition.js';
import type { StateMock } from '../mocks/stateMock.js';
import type { TxRequest } from '#lib/internals/flows/types.js';
import {
	SAFE_EXECUTION_FAILED_MESSAGE,
	SAFE_EXECUTION_MISSING_MESSAGE
} from '#lib/internals/web3/wallet/safeExecution.js';

/**
 * What a retry does with the hashes a step stored, one case per row of the
 * decision (backlog N44; written before executeSteps was split up): complete
 * the step, resolve its Safe proposal again, rebuild it, or wait for the
 * transaction again. Resubmitting a step whose transaction is still on its
 * way spends twice, so each row is also a check that nothing is sent twice.
 */

const SAFE = '0x5637a7552003411c8953feba6e38951a32ab9c49';
const SAFE_TX_HASH = ('0x' + 'a'.repeat(64)) as `0x${string}`;
const NEW_SAFE_TX_HASH = ('0x' + 'e'.repeat(64)) as `0x${string}`;
const MINED_HASH = ('0x' + '1'.repeat(64)) as `0x${string}`;
const OTHER_MINED_HASH = ('0x' + '2'.repeat(64)) as `0x${string}`;

const EXECUTION_SUCCESS = '0x442e715f626346e8c54381002da614f62bee8d27386535b2521ec8540898556e';
const EXECUTION_FAILURE = '0x23428b18acfb3ea64b08dc0c1d296ea9c09702c09083ca5272e64d115b687d23';
const PAYMENT = '0x' + '0'.repeat(64);

const log = (topic0: string, safeTxHash: string = SAFE_TX_HASH) => ({
	address: SAFE,
	topics: [topic0, safeTxHash],
	data: PAYMENT
});
const executed = { status: 'success', logs: [log(EXECUTION_SUCCESS)], blockNumber: 1n };
const executedAndFailed = { status: 'success', logs: [log(EXECUTION_FAILURE)], blockNumber: 1n };
const neverExecuted = { status: 'success', logs: [], blockNumber: 1n };
const reverted = { status: 'reverted', logs: [], blockNumber: 1n };

let mockWaitForReceipt: ReturnType<typeof vi.fn>;
let mockGetReceipt: ReturnType<typeof vi.fn>;
let mockWaitForSafe: ReturnType<typeof vi.fn>;
let mockIsSafeAccount: ReturnType<typeof vi.fn>;

const request = { flowId: 'closeTrove', account: SAFE } as unknown as TxRequest;

async function importContext() {
	const { txContext } = await import('#lib/state/transactions/txContext.svelte.js');
	return txContext;
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.resetModules();

	mockWaitForReceipt = vi.fn().mockResolvedValue(executed);
	mockGetReceipt = vi.fn().mockRejectedValue(new Error('receipt not found'));
	mockWaitForSafe = vi.fn().mockResolvedValue(MINED_HASH);
	mockIsSafeAccount = vi.fn().mockResolvedValue(true);

	vi.doMock('@wagmi/core', () => ({
		waitForTransactionReceipt: mockWaitForReceipt,
		getTransactionReceipt: mockGetReceipt,
		getBlockNumber: vi.fn().mockResolvedValue(0n)
	}));
	vi.doMock('#lib/internals/web3/index.js', () => ({
		wagmiConfig: {},
		waitForSafeTransaction: mockWaitForSafe,
		isSafeAccount: mockIsSafeAccount,
		readWaitingTransactionCount: async () => 0,
		CHAIN_CONFIG: { id: 1, name: 'Ethereum' }
	}));
	vi.doMock(
		'#lib/state/index.js',
		() =>
			({
				wallet: {
					address: SAFE,
					chainId: 1,
					onContextChange: () => () => {}
				}
			}) satisfies StateMock
	);
});

/**
 * A Safe flow whose one step is proposed and resolved to MINED_HASH, then
 * fails to confirm: the step keeps both hashes
 */
async function failedWithBothHashes(txContext: Awaited<ReturnType<typeof importContext>>) {
	const execute = vi.fn().mockResolvedValue(SAFE_TX_HASH);
	mockWaitForReceipt.mockRejectedValueOnce(new Error('timeout waiting for receipt'));
	await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));
	expect(txContext.flow?.status).toBe('error');
	expect(txContext.flow?.steps[0]).toMatchObject({ txHash: MINED_HASH, safeTxHash: SAFE_TX_HASH });
	return execute;
}

describe('retrying a Safe step that stored both hashes', () => {
	it('completes the step without sending or waiting again when the Safe executed it', async () => {
		const txContext = await importContext();
		const execute = await failedWithBothHashes(txContext);
		mockGetReceipt.mockResolvedValueOnce(executed);

		await txContext.retry();

		expect(txContext.flow?.status).toBe('success');
		expect(execute).toHaveBeenCalledTimes(1);
		expect(mockWaitForSafe).toHaveBeenCalledTimes(1);
		expect(mockWaitForReceipt).toHaveBeenCalledTimes(1);
	});

	it('resolves the proposal again, and sends nothing, when the transaction is not the Safe executing it', async () => {
		const txContext = await importContext();
		const execute = await failedWithBothHashes(txContext);
		mockGetReceipt.mockResolvedValueOnce(neverExecuted);
		mockWaitForSafe.mockResolvedValueOnce(OTHER_MINED_HASH);

		await txContext.retry();

		expect(mockWaitForSafe).toHaveBeenCalledTimes(2);
		expect(mockWaitForSafe).toHaveBeenLastCalledWith(SAFE_TX_HASH, expect.any(AbortSignal));
		expect(execute).toHaveBeenCalledTimes(1);
		// The second answer is what it waits on now
		expect(mockWaitForReceipt).toHaveBeenLastCalledWith(
			expect.anything(),
			expect.objectContaining({ hash: OTHER_MINED_HASH })
		);
		expect(txContext.flow?.status).toBe('success');
		expect(txContext.flow?.steps[0]!.txHash).toBe(OTHER_MINED_HASH);
	});

	it('shows the proposal as queued again, not the wrong transaction as mining, while it resolves it', async () => {
		const txContext = await importContext();
		await failedWithBothHashes(txContext);
		mockGetReceipt.mockResolvedValueOnce(neverExecuted);
		let resolve!: (hash: `0x${string}`) => void;
		mockWaitForSafe.mockReturnValueOnce(new Promise((res) => (resolve = res)));

		const retrying = txContext.retry();
		await vi.waitFor(() => expect(mockWaitForSafe).toHaveBeenCalledTimes(2));

		expect(txContext.flow?.steps[0]!.txHash).toBeUndefined();
		expect(txContext.flow?.steps[0]!.status).toBe('confirming');
		expect(txContext.isSafeQueued).toBe(true);
		expect(txContext.isMining).toBe(false);

		resolve(OTHER_MINED_HASH);
		await retrying;
	});

	it('shows the step as confirming while it waits for the transaction again', async () => {
		const txContext = await importContext();
		await failedWithBothHashes(txContext);
		let mined!: (receipt: unknown) => void;
		mockWaitForReceipt.mockReturnValueOnce(new Promise((res) => (mined = res)));

		const retrying = txContext.retry();
		await vi.waitFor(() => expect(mockWaitForReceipt).toHaveBeenCalledTimes(2));

		expect(txContext.flow?.steps[0]!.status).toBe('confirming');
		expect(txContext.isMining).toBe(true);

		mined(executed);
		await retrying;
	});

	it('builds a new proposal when the Safe executed it and the call inside failed', async () => {
		const txContext = await importContext();
		const execute = await failedWithBothHashes(txContext);
		mockGetReceipt.mockResolvedValueOnce(executedAndFailed);
		execute.mockResolvedValueOnce(NEW_SAFE_TX_HASH);
		mockWaitForReceipt.mockResolvedValueOnce({
			status: 'success',
			logs: [log(EXECUTION_SUCCESS, NEW_SAFE_TX_HASH)],
			blockNumber: 1n
		});

		await txContext.retry();

		expect(execute).toHaveBeenCalledTimes(2);
		expect(mockWaitForSafe).toHaveBeenLastCalledWith(NEW_SAFE_TX_HASH, expect.any(AbortSignal));
		expect(txContext.flow?.status).toBe('success');
		expect(txContext.flow?.steps[0]!.safeTxHash).toBe(NEW_SAFE_TX_HASH);
	});

	it('builds a new proposal when the transaction reverted', async () => {
		const txContext = await importContext();
		const execute = await failedWithBothHashes(txContext);
		mockGetReceipt.mockResolvedValueOnce(reverted);
		execute.mockResolvedValueOnce(NEW_SAFE_TX_HASH);
		mockWaitForReceipt.mockResolvedValueOnce({
			status: 'success',
			logs: [log(EXECUTION_SUCCESS, NEW_SAFE_TX_HASH)],
			blockNumber: 1n
		});

		await txContext.retry();

		expect(execute).toHaveBeenCalledTimes(2);
		expect(txContext.flow?.status).toBe('success');
	});

	it('forgets the old hashes while the new proposal is being signed', async () => {
		const txContext = await importContext();
		const execute = await failedWithBothHashes(txContext);
		mockGetReceipt.mockResolvedValueOnce(reverted);
		let sign!: (hash: `0x${string}`) => void;
		execute.mockReturnValueOnce(new Promise((resolve) => (sign = resolve)));

		const retrying = txContext.retry();
		await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));

		// A stale hash would show the old transaction as mining under the wallet prompt
		expect(txContext.flow?.steps[0]!.txHash).toBeUndefined();
		expect(txContext.flow?.steps[0]!.safeTxHash).toBeUndefined();
		expect(txContext.isMining).toBe(false);

		sign(NEW_SAFE_TX_HASH);
		mockWaitForReceipt.mockResolvedValueOnce({
			status: 'success',
			logs: [log(EXECUTION_SUCCESS, NEW_SAFE_TX_HASH)],
			blockNumber: 1n
		});
		await retrying;
	});

	it('waits for the transaction again when it is not mined yet, and checks what the Safe did then', async () => {
		const txContext = await importContext();
		const execute = await failedWithBothHashes(txContext);
		// getTransactionReceipt: not found. It lands later, as a failed Safe call
		mockWaitForReceipt.mockResolvedValueOnce(executedAndFailed);

		await txContext.retry();

		expect(execute).toHaveBeenCalledTimes(1);
		expect(mockWaitForReceipt).toHaveBeenCalledTimes(2);
		expect(mockWaitForReceipt).toHaveBeenLastCalledWith(
			expect.anything(),
			expect.objectContaining({ hash: MINED_HASH, confirmations: 1 })
		);
		expect(txContext.flow?.status).toBe('error');
		expect(txContext.flow?.error).toBe(SAFE_EXECUTION_FAILED_MESSAGE);
	});

	it('keeps the proposal, and says so, when what lands is not the Safe executing it', async () => {
		const txContext = await importContext();
		await failedWithBothHashes(txContext);
		mockWaitForReceipt.mockResolvedValueOnce(neverExecuted);

		await txContext.retry();

		expect(txContext.flow?.error).toBe(SAFE_EXECUTION_MISSING_MESSAGE);
		expect(txContext.flow?.steps[0]!.safeTxHash).toBe(SAFE_TX_HASH);
		expect(txContext.flow?.steps[0]!.txHash).toBeUndefined();
	});
});

describe('retrying a Safe step that stored only its proposal', () => {
	it('resolves the proposal and never proposes again', async () => {
		const txContext = await importContext();
		const execute = vi.fn().mockResolvedValue(SAFE_TX_HASH);
		mockWaitForSafe.mockRejectedValueOnce(new Error('Safe service unreachable'));
		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));
		expect(txContext.flow?.steps[0]).toMatchObject({ safeTxHash: SAFE_TX_HASH });
		expect(txContext.flow?.steps[0]!.txHash).toBeUndefined();

		let resolve!: (hash: `0x${string}`) => void;
		mockWaitForSafe.mockReturnValueOnce(new Promise((res) => (resolve = res)));
		const retrying = txContext.retry();
		await vi.waitFor(() => expect(mockWaitForSafe).toHaveBeenCalledTimes(2));
		expect(txContext.flow?.steps[0]!.status).toBe('confirming');
		resolve(MINED_HASH);
		await retrying;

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
