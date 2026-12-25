import { describe, it, expect, beforeEach, vi } from 'vitest';
import { makeFlowContext } from '../mocks/flowContext.js';
import { walletErrorsOf } from 'web3state-svelte/testing/stand-ins';
import { makeRecipe } from '../mocks/recipe.js';
import type { StateMock } from '../mocks/stateMock.js';
import type { TxRequest } from '#lib/internals/recipes/types.js';
import { blockAt } from 'web3state-svelte/testing/stand-ins';
import {
	SAFE_EXECUTION_FAILED_MESSAGE,
	SAFE_EXECUTION_MISSING_MESSAGE
} from '#lib/internals/web3/wallet/safeExecution.js';
import { testClient } from 'web3state-svelte/testing/stand-ins';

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

const request = { recipeId: 'closeTrove', account: SAFE } as unknown as TxRequest;

async function importContext() {
	const flowContext = await makeFlowContext();
	return flowContext;
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.resetModules();

	mockWaitForReceipt = vi.fn().mockResolvedValue(executed);
	mockGetReceipt = vi.fn().mockRejectedValue(new Error('receipt not found'));
	mockWaitForSafe = vi.fn().mockResolvedValue(MINED_HASH);
	mockIsSafeAccount = vi.fn().mockResolvedValue(true);

	vi.doMock('@wagmi/core', async (importOriginal) => ({
		// wagmi's own errors, real: a flow refuses a wallet with them, and the app words them by class
		...walletErrorsOf(await importOriginal<typeof import('@wagmi/core')>())
	}));
	vi.doMock('viem/actions', async (importOriginal) => ({
		...(await importOriginal<typeof import('viem/actions')>()),
		waitForTransactionReceipt: mockWaitForReceipt,
		getBlock: async () => blockAt(1n),
		// None of the account's transactions waits to be mined
		getTransactionCount: async () => 0,
		getTransactionReceipt: mockGetReceipt,
		// The block the receipts are mined in: a step sent after one waits for
		// the reads to reach it
		getBlockNumber: vi.fn().mockResolvedValue(1n)
	}));
	vi.doMock('#lib/internals/web3/index.js', () => ({
		wagmiConfig: { chains: [], getClient: () => testClient },
		waitForSafeTransaction: mockWaitForSafe,
		isSafeAccount: mockIsSafeAccount,
		readSentTransaction: async () => null,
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
async function failedWithBothHashes(flowContext: Awaited<ReturnType<typeof importContext>>) {
	const send = vi.fn().mockResolvedValue(SAFE_TX_HASH);
	mockWaitForReceipt.mockRejectedValueOnce(new Error('timeout waiting for receipt'));
	await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'S1', send }]));
	expect(flowContext.flow?.status).toBe('error');
	expect(flowContext.flow?.steps[0]).toMatchObject({ hash: MINED_HASH, requestId: SAFE_TX_HASH });
	return send;
}

describe('retrying a Safe step that stored both hashes', () => {
	it('completes the step without sending or waiting again when the Safe executed it', async () => {
		const flowContext = await importContext();
		const send = await failedWithBothHashes(flowContext);
		mockGetReceipt.mockResolvedValueOnce(executed);

		await flowContext.retry();

		expect(flowContext.flow?.status).toBe('success');
		expect(send).toHaveBeenCalledTimes(1);
		expect(mockWaitForSafe).toHaveBeenCalledTimes(1);
		expect(mockWaitForReceipt).toHaveBeenCalledTimes(1);
	});

	it('resolves the proposal again, and sends nothing, when the transaction is not the Safe executing it', async () => {
		const flowContext = await importContext();
		const send = await failedWithBothHashes(flowContext);
		mockGetReceipt.mockResolvedValueOnce(neverExecuted);
		mockWaitForSafe.mockResolvedValueOnce(OTHER_MINED_HASH);

		await flowContext.retry();

		expect(mockWaitForSafe).toHaveBeenCalledTimes(2);
		expect(mockWaitForSafe).toHaveBeenLastCalledWith(SAFE_TX_HASH, expect.any(AbortSignal));
		expect(send).toHaveBeenCalledTimes(1);
		// The second answer is what it waits on now
		expect(mockWaitForReceipt).toHaveBeenLastCalledWith(
			expect.anything(),
			expect.objectContaining({ hash: OTHER_MINED_HASH })
		);
		expect(flowContext.flow?.status).toBe('success');
		expect(flowContext.flow?.steps[0]!.hash).toBe(OTHER_MINED_HASH);
	});

	it('shows the proposal as queued again, not the wrong transaction as mining, while it resolves it', async () => {
		const flowContext = await importContext();
		await failedWithBothHashes(flowContext);
		mockGetReceipt.mockResolvedValueOnce(neverExecuted);
		let resolve!: (hash: `0x${string}`) => void;
		mockWaitForSafe.mockReturnValueOnce(new Promise((res) => (resolve = res)));

		const retrying = flowContext.retry();
		await vi.waitFor(() => expect(mockWaitForSafe).toHaveBeenCalledTimes(2));

		expect(flowContext.flow?.steps[0]!.hash).toBeUndefined();
		expect(flowContext.flow?.steps[0]!.status).toBe('confirming');
		expect(flowContext.flow?.isQueued === true).toBe(true);
		expect(flowContext.flow?.isMining === true).toBe(false);

		resolve(OTHER_MINED_HASH);
		await retrying;
	});

	it('shows the step as confirming while it waits for the transaction again', async () => {
		const flowContext = await importContext();
		await failedWithBothHashes(flowContext);
		let mined!: (receipt: unknown) => void;
		mockWaitForReceipt.mockReturnValueOnce(new Promise((res) => (mined = res)));

		const retrying = flowContext.retry();
		await vi.waitFor(() => expect(mockWaitForReceipt).toHaveBeenCalledTimes(2));

		expect(flowContext.flow?.steps[0]!.status).toBe('confirming');
		expect(flowContext.flow?.isMining === true).toBe(true);

		mined(executed);
		await retrying;
	});

	it('builds a new proposal when the Safe executed it and the call inside failed', async () => {
		const flowContext = await importContext();
		const send = await failedWithBothHashes(flowContext);
		mockGetReceipt.mockResolvedValueOnce(executedAndFailed);
		send.mockResolvedValueOnce(NEW_SAFE_TX_HASH);
		mockWaitForReceipt.mockResolvedValueOnce({
			status: 'success',
			logs: [log(EXECUTION_SUCCESS, NEW_SAFE_TX_HASH)],
			blockNumber: 1n
		});

		await flowContext.retry();

		expect(send).toHaveBeenCalledTimes(2);
		expect(mockWaitForSafe).toHaveBeenLastCalledWith(NEW_SAFE_TX_HASH, expect.any(AbortSignal));
		expect(flowContext.flow?.status).toBe('success');
		expect(flowContext.flow?.steps[0]!.requestId).toBe(NEW_SAFE_TX_HASH);
	});

	// The Safe's nonce went back with it, so the first proposal still stands:
	// proposed a second time, and both signed, it was carried out twice
	it('resolves the proposal again, and sends nothing, when the transaction named reverted', async () => {
		const flowContext = await importContext();
		const send = await failedWithBothHashes(flowContext);
		mockGetReceipt.mockResolvedValueOnce(reverted);
		mockWaitForSafe.mockResolvedValueOnce(OTHER_MINED_HASH);

		await flowContext.retry();

		expect(send).toHaveBeenCalledTimes(1);
		expect(mockWaitForSafe).toHaveBeenLastCalledWith(SAFE_TX_HASH, expect.any(AbortSignal));
		expect(flowContext.flow?.status).toBe('success');
		expect(flowContext.flow?.steps[0]!.hash).toBe(OTHER_MINED_HASH);
	});

	it('forgets the old hashes while the new proposal is being signed', async () => {
		const flowContext = await importContext();
		const send = await failedWithBothHashes(flowContext);
		mockGetReceipt.mockResolvedValueOnce(executedAndFailed);
		let sign!: (hash: `0x${string}`) => void;
		send.mockReturnValueOnce(new Promise((resolve) => (sign = resolve)));

		const retrying = flowContext.retry();
		await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));

		// A stale hash would show the old transaction as mining under the wallet prompt
		expect(flowContext.flow?.steps[0]!.hash).toBeUndefined();
		expect(flowContext.flow?.steps[0]!.requestId).toBeUndefined();
		expect(flowContext.flow?.isMining === true).toBe(false);

		sign(NEW_SAFE_TX_HASH);
		mockWaitForReceipt.mockResolvedValueOnce({
			status: 'success',
			logs: [log(EXECUTION_SUCCESS, NEW_SAFE_TX_HASH)],
			blockNumber: 1n
		});
		await retrying;
	});

	it('waits for the transaction again when it is not mined yet, and checks what the Safe did then', async () => {
		const flowContext = await importContext();
		const send = await failedWithBothHashes(flowContext);
		// getTransactionReceipt: not found. It lands later, as a failed Safe call
		mockWaitForReceipt.mockResolvedValueOnce(executedAndFailed);

		await flowContext.retry();

		expect(send).toHaveBeenCalledTimes(1);
		expect(mockWaitForReceipt).toHaveBeenCalledTimes(2);
		expect(mockWaitForReceipt).toHaveBeenLastCalledWith(
			expect.anything(),
			expect.objectContaining({ hash: MINED_HASH, confirmations: 1 })
		);
		expect(flowContext.flow?.status).toBe('error');
		expect(flowContext.flow?.error).toBe(SAFE_EXECUTION_FAILED_MESSAGE);
	});

	it('keeps the proposal, and says so, when what lands is not the Safe executing it', async () => {
		const flowContext = await importContext();
		await failedWithBothHashes(flowContext);
		mockWaitForReceipt.mockResolvedValueOnce(neverExecuted);

		await flowContext.retry();

		expect(flowContext.flow?.error).toBe(SAFE_EXECUTION_MISSING_MESSAGE);
		expect(flowContext.flow?.steps[0]!.requestId).toBe(SAFE_TX_HASH);
		expect(flowContext.flow?.steps[0]!.hash).toBeUndefined();
	});
});

describe('retrying a Safe step that stored only its proposal', () => {
	it('resolves the proposal and never proposes again', async () => {
		const flowContext = await importContext();
		const send = vi.fn().mockResolvedValue(SAFE_TX_HASH);
		mockWaitForSafe.mockRejectedValueOnce(new Error('Safe service unreachable'));
		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'S1', send }]));
		expect(flowContext.flow?.steps[0]).toMatchObject({ requestId: SAFE_TX_HASH });
		expect(flowContext.flow?.steps[0]!.hash).toBeUndefined();

		let resolve!: (hash: `0x${string}`) => void;
		mockWaitForSafe.mockReturnValueOnce(new Promise((res) => (resolve = res)));
		const retrying = flowContext.retry();
		await vi.waitFor(() => expect(mockWaitForSafe).toHaveBeenCalledTimes(2));
		expect(flowContext.flow?.steps[0]!.status).toBe('confirming');
		resolve(MINED_HASH);
		await retrying;

		expect(send).toHaveBeenCalledTimes(1);
		expect(flowContext.flow?.status).toBe('success');
	});
});

// The flow settings import the wallet by path: hand them the one this test's
// mock of the barrel holds
beforeEach(() => {
	vi.doMock('#lib/state/account/wallet.svelte.js', async () => ({
		wallet: (await import('#lib/state/index.js')).wallet
	}));
});
