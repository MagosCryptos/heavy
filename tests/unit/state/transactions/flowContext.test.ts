import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ContractFunctionExecutionError, UserRejectedRequestError } from 'viem';
import { getBlockNumber } from '@wagmi/core';
import { waitForTransactionReceipt } from 'viem/actions';
import { makeFlowContext } from '../../../mocks/flowContext.js';
import { readSentTransaction } from '#lib/internals/web3/index.js';

const flowContext = await makeFlowContext();
import type { TxRequest } from '#lib/internals/recipes/types.js';
import type { Web3FlowStepOptions } from '#lib/web3state/index.js';

// Mock wagmi
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success' })
}));
vi.mock('@wagmi/core', () => ({
	getTransactionReceipt: vi.fn().mockRejectedValue(new Error('receipt not found')),
	getBlockNumber: vi.fn().mockResolvedValue(0n)
}));

vi.mock('#lib/internals/web3/index.js', () => ({
	noteMinedTransaction: vi.fn(),
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
	wagmiConfig: { getClient: () => ({}) },
	waitForSafeTransaction: vi.fn(),
	// EOA by default — Safe behavior is exercised in flowContext-safe.test.ts.
	isSafeAccount: vi.fn().mockResolvedValue(false),
	readSentTransaction: vi.fn(async () => null),
	readWaitingTransactionCount: async () => 0
}));

vi.mock('#lib/state/index.js', () => ({
	wallet: {
		address: '0x1234',
		chainId: 1,
		onContextChange: () => () => {}
	}
}));

describe('flowContext', () => {
	beforeEach(() => {
		flowContext.dismiss();
	});

	describe('initialization', () => {
		it('starts with closed modal and no flow', () => {
			expect(flowContext.isOpen).toBe(false);
			expect(flowContext.flow).toBe(null);
			expect(flowContext.flow?.currentStep ?? null).toBe(null);
			expect(flowContext.flow?.status === 'success').toBe(false);
			expect(flowContext.flow?.status === 'error').toBe(false);
		});
	});

	describe('modal control', () => {
		it('close() sets isOpen to false', () => {
			// Manually set isOpen to true for testing
			flowContext.isOpen = true;
			expect(flowContext.isOpen).toBe(true);

			flowContext.close();
			expect(flowContext.isOpen).toBe(false);
		});

		it('dismiss() closes modal and clears flow', () => {
			flowContext.isOpen = true;
			flowContext.dismiss();

			expect(flowContext.isOpen).toBe(false);
			expect(flowContext.flow).toBe(null);
		});
	});

	describe('startFlow', () => {
		// Sped up or cancelled in the wallet before the read RPC heard of it, a
		// transaction is found by what the wallet's own node says of it
		it("asks the wallet's own node for the transaction a step sent", async () => {
			const hash = `0x${'c'.repeat(64)}` as const;
			const definition = {
				title: 'Test Flow',
				getSteps: async () => [{ id: 'step1', label: 'Step 1', send: async () => hash }],
				getSuccessMessage: () => 'Success!',
				getBackLink: () => ({ path: 'loan/' as const, label: 'Back' }),
				getSuccessLink: () => ({ path: '/' as const, label: 'Done' })
			};

			// The account the wallet is connected as
			const request = { recipeId: 'testFlow', account: '0x1234' } as unknown as TxRequest;

			expect(await flowContext.startFlow(request, definition)).toBe(true);

			expect(vi.mocked(readSentTransaction).mock.calls).toEqual([[hash]]);
		});

		it('initializes flow state correctly', async () => {
			const mockExecute = vi.fn().mockResolvedValue('0x1234' as `0x${string}`);

			const request = {
				recipeId: 'testFlow',
				account: '0x1234567890123456789012345678901234567890' as const
			};

			const definition = {
				title: 'Test Flow',
				getSteps: vi.fn().mockResolvedValue([
					{
						id: 'step1',
						label: 'Step 1',
						send: mockExecute
					}
				]),
				getSuccessMessage: () => 'Success!',
				getBackLink: () => ({ path: 'loan/' as const, label: 'Back' }),
				getSuccessLink: () => ({ path: '/' as const, label: 'Done' })
			};

			// Start the flow (don't await - we just want to check initial state)
			const flowPromise = flowContext.startFlow(request, definition);

			// Give it a moment to initialize
			await new Promise((resolve) => setTimeout(resolve, 10));

			expect(flowContext.isOpen).toBe(true);
			expect(flowContext.flow).not.toBe(null);
			expect(flowContext.flow?.label).toBe('Test Flow');
			expect(flowContext.flow?.steps).toHaveLength(1);

			// Clean up
			await flowPromise.catch(() => {}); // Ignore errors from mock
		});
	});

	// Building steps is async, and the modal is not open while it happens — so
	// the user can leave the form and submit somewhere else before the first
	// build finishes. The slower build must not install its flow over the newer
	// one and start prompting for a transaction the user walked away from.
	describe('startFlow preparation races', () => {
		function deferredDefinition(title: string, send = vi.fn()) {
			let release: (steps: Web3FlowStepOptions[]) => void = () => {};
			const definition = {
				title,
				getSteps: () =>
					new Promise<Web3FlowStepOptions[]>((resolve) => {
						release = resolve;
					}),
				getSuccessMessage: () => 'ok'
			};
			const settle = () => release([{ id: 'step1', label: 'Step 1', send }]);
			return { definition, settle, send };
		}

		// Must match the mocked wallet address, or assertExecutionContext refuses
		// the step before send() is reached.
		const account = '0x1234' as const;
		const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

		it('a preparation superseded by a newer one never installs its flow', async () => {
			const slow = deferredDefinition('Slow Flow');
			const fast = deferredDefinition('Fast Flow');

			const slowPromise = flowContext.startFlow(
				{ recipeId: 'adjustTrove', account } as unknown as TxRequest,
				slow.definition
			);
			await tick();

			const fastPromise = flowContext.startFlow(
				{ recipeId: 'stakeLqty', account } as unknown as TxRequest,
				fast.definition
			);
			await tick();

			fast.settle();
			await tick();
			expect(flowContext.flow?.label).toBe('Fast Flow');

			// The slow build finishes last. It must not replace what is on screen.
			slow.settle();
			await expect(slowPromise).resolves.toBe(false);
			expect(flowContext.flow?.label).toBe('Fast Flow');
			expect(slow.send).not.toHaveBeenCalled();

			await fastPromise.catch(() => {});
		});

		it('a preparation cancelled by dismiss() does not reopen the modal', async () => {
			const slow = deferredDefinition('Slow Flow');

			const slowPromise = flowContext.startFlow(
				{ recipeId: 'adjustTrove', account } as unknown as TxRequest,
				slow.definition
			);
			await tick();

			flowContext.dismiss();

			slow.settle();
			await expect(slowPromise).resolves.toBe(false);

			expect(flowContext.isOpen).toBe(false);
			expect(flowContext.flow).toBe(null);
			expect(slow.send).not.toHaveBeenCalled();
		});

		it('the winning preparation still executes its steps', async () => {
			const only = deferredDefinition('Only Flow');

			const promise = flowContext.startFlow(
				{ recipeId: 'adjustTrove', account } as unknown as TxRequest,
				only.definition
			);
			await tick();

			only.settle();
			await promise;

			expect(flowContext.flow?.label).toBe('Only Flow');
			expect(only.send).toHaveBeenCalledTimes(1);
		});
	});

	// startFlow's answer is whether the flow it started completed. A run that
	// was left behind (the modal dismissed, another flow started) finishes
	// whenever its wallet prompt does, and must not report the newer flow's end.
	describe('startFlow result', () => {
		const account = '0x1234' as const;
		const request = (recipeId: string) => ({ recipeId, account }) as unknown as TxRequest;
		const definition = (title: string, send: Web3FlowStepOptions['send']) => ({
			title,
			getSteps: async () => [{ id: 'step1', label: 'Step 1', send }],
			getSuccessMessage: () => 'ok'
		});
		const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

		it('is true for a flow that completed', async () => {
			const done = await flowContext.startFlow(
				request('adjustTrove'),
				definition('Quick', async () => '0xaa')
			);

			expect(done).toBe(true);
		});

		it('is false for a flow left behind, whatever the flow after it did', async () => {
			let sign: (hash: `0x${string}`) => void = () => {};
			const abandoned = flowContext.startFlow(
				request('adjustTrove'),
				definition('Abandoned', () => new Promise((resolve) => (sign = resolve)))
			);
			await tick();
			flowContext.dismiss();

			const newer = await flowContext.startFlow(
				request('stakeLqty'),
				definition('Newer', async () => '0xbb')
			);
			expect(newer).toBe(true);
			expect(flowContext.flow?.status === 'success').toBe(true);

			// The wallet answers the first prompt only now
			sign('0xaa');

			await expect(abandoned).resolves.toBe(false);
			expect(flowContext.flow?.label).toBe('Newer');
		});
	});

	describe('step outcomes', () => {
		const account = '0x1234' as const;

		function definitionWith(steps: Web3FlowStepOptions[]) {
			return {
				title: 'Test Flow',
				getSteps: vi.fn().mockResolvedValue(steps),
				getSuccessMessage: () => 'ok'
			};
		}

		it('reports a wallet rejection as one sentence, not the viem dump', async () => {
			const rejection = new ContractFunctionExecutionError(
				new UserRejectedRequestError(new Error('User rejected the request.')),
				{
					abi: [],
					args: [1n],
					contractAddress: '0x1234567890123456789012345678901234567890',
					functionName: 'closeTroveToRawETH',
					sender: '0x1234567890123456789012345678901234567890'
				}
			);
			const definition = definitionWith([
				{ id: 'step1', label: 'Step 1', send: vi.fn().mockRejectedValue(rejection) }
			]);

			const succeeded = await flowContext.startFlow({ recipeId: 'testFlow', account }, definition);

			expect(succeeded).toBe(false);
			expect(flowContext.flow?.error).toBe('Rejected in your wallet.');
			expect(flowContext.flow?.steps[0]?.error?.message).toBe('Rejected in your wallet.');
		});

		// Leaving then, unwarned, lost track of a transaction Retry would wait on
		it('stays in flight when the wait for its receipt fails: it may still be mined', async () => {
			vi.mocked(waitForTransactionReceipt).mockRejectedValueOnce(new Error('RPC down'));
			const definition = definitionWith([
				{ id: 'step1', label: 'Step 1', send: vi.fn().mockResolvedValue('0xaa') }
			]);

			await flowContext.startFlow({ recipeId: 'testFlow', account }, definition);

			expect(flowContext.flow?.status === 'error').toBe(true);
			expect(flowContext.flow?.steps[0]?.hash).toBe('0xaa');
			expect(flowContext.flow?.inFlight === true).toBe(true);
		});

		it('is not in flight once its transaction is mined, reverted or not', async () => {
			vi.mocked(waitForTransactionReceipt).mockResolvedValueOnce({ status: 'reverted' } as never);
			const definition = definitionWith([
				{ id: 'step1', label: 'Step 1', send: vi.fn().mockResolvedValue('0xaa') }
			]);

			await flowContext.startFlow({ recipeId: 'testFlow', account }, definition);

			expect(flowContext.flow?.status === 'error').toBe(true);
			expect(flowContext.flow?.inFlight === true).toBe(false);
		});

		it('is not in flight when the wallet sent nothing', async () => {
			const definition = definitionWith([
				{
					id: 'step1',
					label: 'Step 1',
					send: vi.fn().mockRejectedValue(new Error('User rejected the request.'))
				}
			]);

			await flowContext.startFlow({ recipeId: 'testFlow', account }, definition);

			expect(flowContext.flow?.status === 'error').toBe(true);
			expect(flowContext.flow?.inFlight === true).toBe(false);
		});

		// Simulated on a node that hasn't seen the approval, the step that
		// spends it would revert for a reason the chain doesn't have
		it('sends a step only once the reads have reached the block the step before was mined in', async () => {
			vi.mocked(waitForTransactionReceipt)
				.mockResolvedValueOnce({ status: 'success', blockNumber: 77n } as never)
				.mockResolvedValueOnce({ status: 'success', blockNumber: 78n } as never);
			vi.mocked(getBlockNumber).mockClear().mockResolvedValue(77n);
			const approve = vi.fn().mockResolvedValue('0xaa');
			const open = vi.fn().mockResolvedValue('0xbb');
			const definition = definitionWith([
				{ id: 'approve', label: 'Approve', send: approve },
				{ id: 'open', label: 'Open', send: open }
			]);

			await flowContext.startFlow({ recipeId: 'testFlow', account }, definition);

			// Not asked for the first step: nothing was mined before it
			expect(getBlockNumber).toHaveBeenCalledTimes(1);
			const [asked] = vi.mocked(getBlockNumber).mock.invocationCallOrder;
			expect(asked).toBeGreaterThan(approve.mock.invocationCallOrder[0]!);
			expect(asked).toBeLessThan(open.mock.invocationCallOrder[0]!);
		});
	});
});

// The flow context imports the wallet by path: hand
// it the wallet and the banner's count this file's mock of the barrel holds
vi.mock('#lib/state/account/wallet.svelte.js', async () => ({
	wallet: (await import('#lib/state/index.js')).wallet
}));
vi.mock('#lib/state/account/waitingTransactions.svelte.js', async () => {
	const state = (await import('#lib/state/index.js')) as { waitingTransactions?: unknown };
	return {
		waitingTransactions: 'waitingTransactions' in state ? state.waitingTransactions : undefined
	};
});
