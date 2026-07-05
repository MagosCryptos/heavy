import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { TxRequest, TxStepDefinition } from '$lib/transactions/types';

const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;
const MOCK_TX_HASH_2 =
	'0x1111111111111111111111111111111111111111111111111111111111111111' as `0x${string}`;

let mockWaitForTransactionReceipt: ReturnType<typeof vi.fn>;

const request = { flowId: 'closeTrove', account: '0x1234' } as unknown as TxRequest;

function makeDefinition(steps: TxStepDefinition[]) {
	return {
		title: 'Test Flow',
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

		vi.doMock('@wagmi/core', () => ({
			waitForTransactionReceipt: mockWaitForTransactionReceipt
		}));
		vi.doMock('$lib/web3', () => ({ wagmiConfig: {} }));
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
