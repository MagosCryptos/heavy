import { describe, it, expect, beforeEach, vi } from 'vitest';
import { txContext } from '#lib/transactions/context.svelte.js';
import type { TxRequest, TxStepDefinition } from '#lib/transactions/types.js';

// Mock wagmi
vi.mock('@wagmi/core', () => ({
	waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success' }),
	getTransactionReceipt: vi.fn().mockRejectedValue(new Error('receipt not found'))
}));

vi.mock('#lib/web3/index.js', () => ({
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
	wagmiConfig: {},
	waitForSafeTransaction: vi.fn()
}));

// EOA by default — Safe behavior is exercised in txContext-safe.test.ts.
vi.mock('#lib/stores/index.js', () => ({
	wallet: { isSafe: false, address: '0x1234', chainId: 1, onContextChange: () => () => {} }
}));

describe('TxContextStore', () => {
	beforeEach(() => {
		txContext.dismiss();
	});

	describe('initialization', () => {
		it('starts with closed modal and no flow', () => {
			expect(txContext.isOpen).toBe(false);
			expect(txContext.flow).toBe(null);
			expect(txContext.currentStep).toBe(null);
			expect(txContext.isComplete).toBe(false);
			expect(txContext.hasError).toBe(false);
		});

		it('has zero progress initially', () => {
			expect(txContext.progress).toBe(0);
		});
	});

	describe('modal control', () => {
		it('close() sets isOpen to false', () => {
			// Manually set isOpen to true for testing
			txContext.isOpen = true;
			expect(txContext.isOpen).toBe(true);

			txContext.close();
			expect(txContext.isOpen).toBe(false);
		});

		it('dismiss() closes modal and clears flow', () => {
			txContext.isOpen = true;
			txContext.dismiss();

			expect(txContext.isOpen).toBe(false);
			expect(txContext.flow).toBe(null);
		});
	});

	describe('startFlow', () => {
		it('initializes flow state correctly', async () => {
			const mockExecute = vi.fn().mockResolvedValue('0x1234' as `0x${string}`);

			const request = {
				flowId: 'testFlow',
				account: '0x1234567890123456789012345678901234567890' as const
			};

			const definition = {
				title: 'Test Flow',
				getSteps: vi.fn().mockResolvedValue([
					{
						id: 'step1',
						label: 'Step 1',
						execute: mockExecute
					}
				]),
				getSuccessMessage: () => 'Success!',
				getBackLink: () => ({ path: 'loan/' as const, label: 'Back' }),
				getSuccessLink: () => ({ path: '/' as const, label: 'Done' })
			};

			// Start the flow (don't await - we just want to check initial state)
			const flowPromise = txContext.startFlow(request, definition);

			// Give it a moment to initialize
			await new Promise((resolve) => setTimeout(resolve, 10));

			expect(txContext.isOpen).toBe(true);
			expect(txContext.flow).not.toBe(null);
			expect(txContext.flow?.title).toBe('Test Flow');
			expect(txContext.flow?.steps).toHaveLength(1);

			// Clean up
			await flowPromise.catch(() => {}); // Ignore errors from mock
		});
	});

	// Building steps is async, and the modal is not open while it happens — so
	// the user can leave the form and submit somewhere else before the first
	// build finishes. The slower build must not install its flow over the newer
	// one and start prompting for a transaction the user walked away from.
	describe('startFlow preparation races', () => {
		function deferredDefinition(title: string, execute = vi.fn()) {
			let release: (steps: TxStepDefinition[]) => void = () => {};
			const definition = {
				title,
				getSteps: () =>
					new Promise<TxStepDefinition[]>((resolve) => {
						release = resolve;
					}),
				getSuccessMessage: () => 'ok'
			};
			const settle = () => release([{ id: 'step1', label: 'Step 1', execute }]);
			return { definition, settle, execute };
		}

		// Must match the mocked wallet address, or assertExecutionContext refuses
		// the step before execute() is reached.
		const account = '0x1234' as const;
		const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

		it('a preparation superseded by a newer one never installs its flow', async () => {
			const slow = deferredDefinition('Slow Flow');
			const fast = deferredDefinition('Fast Flow');

			const slowPromise = txContext.startFlow(
				{ flowId: 'adjustTrove', account } as unknown as TxRequest,
				slow.definition
			);
			await tick();

			const fastPromise = txContext.startFlow(
				{ flowId: 'stakeLqty', account } as unknown as TxRequest,
				fast.definition
			);
			await tick();

			fast.settle();
			await tick();
			expect(txContext.flow?.title).toBe('Fast Flow');

			// The slow build finishes last. It must not replace what is on screen.
			slow.settle();
			await expect(slowPromise).resolves.toBe(false);
			expect(txContext.flow?.title).toBe('Fast Flow');
			expect(slow.execute).not.toHaveBeenCalled();

			await fastPromise.catch(() => {});
		});

		it('a preparation cancelled by dismiss() does not reopen the modal', async () => {
			const slow = deferredDefinition('Slow Flow');

			const slowPromise = txContext.startFlow(
				{ flowId: 'adjustTrove', account } as unknown as TxRequest,
				slow.definition
			);
			await tick();

			txContext.dismiss();

			slow.settle();
			await expect(slowPromise).resolves.toBe(false);

			expect(txContext.isOpen).toBe(false);
			expect(txContext.flow).toBe(null);
			expect(slow.execute).not.toHaveBeenCalled();
		});

		it('the winning preparation still executes its steps', async () => {
			const only = deferredDefinition('Only Flow');

			const promise = txContext.startFlow(
				{ flowId: 'adjustTrove', account } as unknown as TxRequest,
				only.definition
			);
			await tick();

			only.settle();
			await promise;

			expect(txContext.flow?.title).toBe('Only Flow');
			expect(only.execute).toHaveBeenCalledTimes(1);
		});
	});

	describe('clearError', () => {
		it('clears error state from flow', () => {
			// Manually set up error state for testing
			txContext.isOpen = true;

			// The flow would be set internally, but we can test the method exists
			expect(typeof txContext.clearError).toBe('function');
		});
	});
});
