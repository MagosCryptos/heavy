import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { TxRequest, TxStepDefinition } from '$lib/transactions/types';

const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;
const MOCK_TX_HASH_2 =
	'0x1111111111111111111111111111111111111111111111111111111111111111' as `0x${string}`;

let mockWaitForTransactionReceipt: ReturnType<typeof vi.fn>;
let mockGetTransactionReceipt: ReturnType<typeof vi.fn>;

const request = { flowId: 'closeTrove', account: '0x1234' } as unknown as TxRequest;

function makeDefinition(steps: TxStepDefinition[], title = 'Test Flow') {
	return {
		title,
		getSteps: async () => steps,
		getSuccessMessage: () => 'done'
	};
}

async function importContext() {
	const { txContext } = await import('$lib/transactions/context.svelte');
	return txContext;
}

describe('txContext retry', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockWaitForTransactionReceipt = vi.fn().mockResolvedValue({ status: 'success' });
		// Default: transaction not found yet (still pending)
		mockGetTransactionReceipt = vi.fn().mockRejectedValue(new Error('receipt not found'));

		vi.doMock('@wagmi/core', () => ({
			waitForTransactionReceipt: mockWaitForTransactionReceipt,
			getTransactionReceipt: mockGetTransactionReceipt
		}));
		vi.doMock('$lib/web3', () => ({ wagmiConfig: {}, waitForSafeTransaction: vi.fn() }));
		vi.doMock('$lib/stores', () => ({ wallet: { isSafe: false } }));
	});

	it('re-executes the failed step and completes the flow', async () => {
		const txContext = await importContext();

		const execute = vi
			.fn()
			.mockRejectedValueOnce(new Error('user rejected'))
			.mockResolvedValueOnce(MOCK_TX_HASH);

		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'Step 1', execute }]));

		expect(txContext.flow?.status).toBe('error');
		expect(txContext.flow?.error).toBe('user rejected');

		await txContext.retry();

		expect(execute).toHaveBeenCalledTimes(2);
		expect(txContext.flow?.status).toBe('success');
		expect(txContext.flow?.steps[0].status).toBe('success');
	});

	it('does not re-execute steps that already succeeded', async () => {
		const txContext = await importContext();

		const execute1 = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		const execute2 = vi
			.fn()
			.mockRejectedValueOnce(new Error('boom'))
			.mockResolvedValueOnce(MOCK_TX_HASH_2);

		await txContext.startFlow(
			request,
			makeDefinition([
				{ id: 's1', label: 'Step 1', execute: execute1 },
				{ id: 's2', label: 'Step 2', execute: execute2 }
			])
		);

		expect(txContext.flow?.status).toBe('error');
		expect(txContext.flow?.currentStepIndex).toBe(1);

		await txContext.retry();

		expect(execute1).toHaveBeenCalledTimes(1);
		expect(execute2).toHaveBeenCalledTimes(2);
		expect(txContext.flow?.status).toBe('success');
	});

	it('re-waits for an already-submitted transaction instead of re-submitting', async () => {
		const txContext = await importContext();

		mockWaitForTransactionReceipt
			.mockRejectedValueOnce(new Error('timeout waiting for receipt'))
			.mockResolvedValueOnce({ status: 'success' });

		const execute = vi.fn().mockResolvedValue(MOCK_TX_HASH);

		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'Step 1', execute }]));

		expect(txContext.flow?.status).toBe('error');
		expect(txContext.flow?.steps[0].txHash).toBe(MOCK_TX_HASH);

		await txContext.retry();

		// The transaction was submitted once; retry only re-waited
		expect(execute).toHaveBeenCalledTimes(1);
		expect(mockWaitForTransactionReceipt).toHaveBeenCalledTimes(2);
		expect(mockWaitForTransactionReceipt).toHaveBeenLastCalledWith(
			expect.anything(),
			expect.objectContaining({ hash: MOCK_TX_HASH })
		);
		expect(txContext.flow?.status).toBe('success');
	});

	it('is a no-op when the flow has not failed', async () => {
		const txContext = await importContext();

		const execute = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'Step 1', execute }]));

		expect(txContext.flow?.status).toBe('success');

		await txContext.retry();

		expect(execute).toHaveBeenCalledTimes(1);
		expect(txContext.flow?.status).toBe('success');
	});

	// Regression for the fresh-submit path. executeSteps used to discard the
	// receipt returned by waitForTransactionReceipt and mark the step
	// successful unconditionally. Because viem resolves (rather than throws)
	// on a mined revert, a reverted transaction advanced the flow and ended in
	// a success message. The retry path checked the status all along; only the
	// common path did not.
	it('fails the flow when a newly submitted transaction mines reverted', async () => {
		const txContext = await importContext();

		mockWaitForTransactionReceipt.mockResolvedValueOnce({ status: 'reverted' });

		const execute = vi.fn().mockResolvedValue(MOCK_TX_HASH);

		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'Step 1', execute }]));

		expect(txContext.flow?.status).toBe('error');
		expect(txContext.flow?.steps[0].status).toBe('error');
		expect(txContext.flow?.error).toMatch(/reverted/i);
	});

	it('does not run later steps when an earlier one mines reverted', async () => {
		const txContext = await importContext();

		mockWaitForTransactionReceipt.mockResolvedValueOnce({ status: 'reverted' });

		const first = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		const second = vi.fn().mockResolvedValue(MOCK_TX_HASH_2);

		await txContext.startFlow(
			request,
			makeDefinition([
				{ id: 's1', label: 'Step 1', execute: first },
				{ id: 's2', label: 'Step 2', execute: second }
			])
		);

		expect(first).toHaveBeenCalledTimes(1);
		expect(second).not.toHaveBeenCalled();
		expect(txContext.flow?.status).toBe('error');
	});

	it('re-submits a transaction that mined but reverted', async () => {
		const txContext = await importContext();

		// viem RESOLVES with the receipt for a mined revert — it does not
		// throw. So the first wait returns status 'reverted' and executeSteps
		// raises on the status check; the retry then finds the same
		// mined-reverted receipt on the stored hash and rebuilds the step.
		mockWaitForTransactionReceipt
			.mockResolvedValueOnce({ status: 'reverted' })
			.mockResolvedValueOnce({ status: 'success' });
		mockGetTransactionReceipt.mockResolvedValueOnce({ status: 'reverted' });

		const execute = vi
			.fn()
			.mockResolvedValueOnce(MOCK_TX_HASH)
			.mockResolvedValueOnce(MOCK_TX_HASH_2);

		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'Step 1', execute }]));
		expect(txContext.flow?.status).toBe('error');

		await txContext.retry();

		// The reverted transaction can never succeed — the step was rebuilt
		// and re-submitted as a new transaction
		expect(execute).toHaveBeenCalledTimes(2);
		expect(txContext.flow?.status).toBe('success');
		expect(txContext.flow?.steps[0].txHash).toBe(MOCK_TX_HASH_2);
	});

	it('completes the step when the transaction turns out to have mined successfully', async () => {
		const txContext = await importContext();

		mockWaitForTransactionReceipt
			.mockRejectedValueOnce(new Error('timeout'))
			.mockResolvedValue({ status: 'success' });
		mockGetTransactionReceipt.mockResolvedValueOnce({ status: 'success' });

		const execute = vi.fn().mockResolvedValue(MOCK_TX_HASH);

		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'Step 1', execute }]));
		expect(txContext.flow?.status).toBe('error');

		await txContext.retry();

		// No re-submission and no re-wait — the receipt already exists
		expect(execute).toHaveBeenCalledTimes(1);
		expect(mockWaitForTransactionReceipt).toHaveBeenCalledTimes(1);
		expect(txContext.flow?.status).toBe('success');
	});

	it('does not let a suspended stale flow hijack a newer flow', async () => {
		const txContext = await importContext();

		// Flow A's execute suspends (wallet prompt open)
		let resolveA!: (hash: `0x${string}`) => void;
		const executeA = vi.fn(
			() => new Promise<`0x${string}`>((resolve) => (resolveA = resolve))
		);
		const flowAPromise = txContext.startFlow(
			request,
			makeDefinition([{ id: 'a1', label: 'A step', execute: executeA }], 'Flow A')
		);
		await Promise.resolve();

		// User dismisses and starts flow B, which completes
		txContext.dismiss();
		const executeB = vi.fn().mockResolvedValue(MOCK_TX_HASH_2);
		await txContext.startFlow(
			{ flowId: 'stakeLqty', account: '0x1234' } as unknown as TxRequest,
			makeDefinition([{ id: 'b1', label: 'B step', execute: executeB }], 'Flow B')
		);
		expect(txContext.flow?.status).toBe('success');

		// Flow A's suspended loop resumes — it must not touch flow B's state
		resolveA(MOCK_TX_HASH);
		await flowAPromise;

		expect(txContext.flow?.title).toBe('Flow B');
		expect(txContext.flow?.status).toBe('success');
		expect(txContext.flow?.steps[0].id).toBe('b1');
		expect(txContext.flow?.steps[0].status).toBe('success');
		expect(txContext.flow?.steps[0].txHash).toBe(MOCK_TX_HASH_2);
	});

	it('is a no-op after the flow is dismissed', async () => {
		const txContext = await importContext();

		const execute = vi.fn().mockRejectedValue(new Error('fail'));
		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'Step 1', execute }]));
		expect(txContext.flow?.status).toBe('error');

		txContext.dismiss();
		await txContext.retry();

		expect(execute).toHaveBeenCalledTimes(1);
		expect(txContext.flow).toBeNull();
	});
});
