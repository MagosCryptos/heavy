import { describe, it, expect, beforeEach, vi } from 'vitest';
import { makeFlowContext } from '../mocks/flowContext.js';
import { makeRecipe } from '../mocks/recipe.js';
import type { StateMock } from '../mocks/stateMock.js';
import type { TxRequest } from '#lib/internals/recipes/types.js';

const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;
const REPLACEMENT_HASH =
	'0x2222222222222222222222222222222222222222222222222222222222222222' as `0x${string}`;

const ACCOUNT = '0x1234';
const OTHER_ACCOUNT = '0x5678';
const CHAIN_ID = 1;

type OnReplaced = (r: { reason: string; transaction: { hash: `0x${string}` } }) => void;

let mockWaitForTransactionReceipt: (...args: never[]) => unknown;
let mockGetTransactionReceipt: ReturnType<typeof vi.fn>;
let walletMock: NonNullable<StateMock['wallet']>;
let notifyContextChange: () => void;

const request = { recipeId: 'closeTrove', account: ACCOUNT } as unknown as TxRequest;

async function importContext() {
	const flowContext = await makeFlowContext();
	return flowContext;
}

/**
 * Stand in for viem: it RESOLVES with the replacement's receipt (a wallet
 * cancellation is a successful 0-value self-transfer) and reports the reason
 * only through onReplaced.
 */
function receiptReplacedBy(reason: string, hash: `0x${string}` = REPLACEMENT_HASH) {
	return vi
		.fn()
		.mockImplementation(async (_config: unknown, params: { onReplaced?: OnReplaced }) => {
			params.onReplaced?.({ reason, transaction: { hash } });
			return { status: 'success' };
		});
}

describe('flowContext — replaced transactions', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockWaitForTransactionReceipt = vi.fn().mockResolvedValue({ status: 'success' });
		mockGetTransactionReceipt = vi.fn().mockRejectedValue(new Error('receipt not found'));

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: (...args: never[]) => mockWaitForTransactionReceipt(...args)
		}));
		vi.doMock('@wagmi/core', () => ({
			getBlockNumber: async () => 1n,
			getBlock: async () => ({
				number: 1n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			getClient: () => undefined,
			getTransactionReceipt: mockGetTransactionReceipt
		}));

		const listeners = new Set<() => void>();
		notifyContextChange = () => listeners.forEach((cb) => cb());
		walletMock = {
			address: ACCOUNT,
			chainId: CHAIN_ID,
			onContextChange: (cb: () => void) => {
				listeners.add(cb);
				return () => listeners.delete(cb);
			}
		};

		vi.doMock('#lib/internals/web3/index.js', () => ({
			noteMinedTransaction: vi.fn(),
			wagmiConfig: { getClient: () => ({}) },
			waitForSafeTransaction: vi.fn(),
			isSafeAccount: vi.fn().mockResolvedValue(false),
			readSentTransaction: async () => null,
			readWaitingTransactionCount: async () => 0,
			CHAIN_CONFIG: { id: CHAIN_ID, name: 'Ethereum' }
		}));
		vi.doMock('#lib/state/index.js', () => ({ wallet: walletMock }) satisfies StateMock);
	});

	it('fails the flow when the user cancels from their wallet', async () => {
		// The cancellation itself mines successfully, so the receipt says
		// 'success'. Only onReplaced distinguishes it from the real transaction.
		mockWaitForTransactionReceipt = receiptReplacedBy('cancelled');
		const flowContext = await importContext();

		const send = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Step 1', send }]));

		expect(flowContext.flow?.status).toBe('error');
		expect(flowContext.flow?.error).toMatch(/cancelled/i);
	});

	it('does not advance to later steps after a cancellation', async () => {
		mockWaitForTransactionReceipt = receiptReplacedBy('cancelled');
		const flowContext = await importContext();

		const execute1 = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		const execute2 = vi.fn().mockResolvedValue(MOCK_TX_HASH);

		await flowContext.startFlow(
			request,
			makeRecipe([
				{ id: 'approve', label: 'Approve', send: execute1 },
				{ id: 'act', label: 'Act', send: execute2 }
			])
		);

		expect(execute1).toHaveBeenCalledTimes(1);
		expect(execute2).not.toHaveBeenCalled();
		expect(flowContext.flow?.status === 'success').toBe(false);
	});

	it('clears the hash so a retry resubmits rather than re-waiting', async () => {
		mockWaitForTransactionReceipt = receiptReplacedBy('cancelled');
		const flowContext = await importContext();

		const send = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Step 1', send }]));

		// The cancelled transaction never did this step's work; waiting on it
		// again would hang forever.
		expect(flowContext.flow?.steps[0]!.hash).toBeUndefined();

		mockWaitForTransactionReceipt = vi.fn().mockResolvedValue({ status: 'success' });
		await flowContext.retry();

		expect(send).toHaveBeenCalledTimes(2);
		expect(flowContext.flow?.status).toBe('success');
	});

	it('follows a repriced transaction to success', async () => {
		// "Speed up" in the wallet: same intent, new hash. It must NOT fail.
		mockWaitForTransactionReceipt = receiptReplacedBy('repriced');
		const flowContext = await importContext();

		const send = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Step 1', send }]));

		expect(flowContext.flow?.status).toBe('success');
		expect(flowContext.flow?.steps[0]!.hash).toBe(REPLACEMENT_HASH);
	});

	it('fails on an unrelated replacement', async () => {
		mockWaitForTransactionReceipt = receiptReplacedBy('replaced');
		const flowContext = await importContext();

		const send = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Step 1', send }]));

		expect(flowContext.flow?.status).toBe('error');
		expect(flowContext.flow?.error).toMatch(/replaced/i);
	});
});

describe('flowContext — a wallet change must not lose a submitted hash', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockWaitForTransactionReceipt = vi.fn().mockResolvedValue({ status: 'success' });
		mockGetTransactionReceipt = vi.fn().mockRejectedValue(new Error('receipt not found'));

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: (...args: never[]) => mockWaitForTransactionReceipt(...args)
		}));
		vi.doMock('@wagmi/core', () => ({
			getBlockNumber: async () => 1n,
			getBlock: async () => ({
				number: 1n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			getClient: () => undefined,
			getTransactionReceipt: mockGetTransactionReceipt
		}));

		const listeners = new Set<() => void>();
		notifyContextChange = () => listeners.forEach((cb) => cb());
		walletMock = {
			address: ACCOUNT,
			chainId: CHAIN_ID,
			onContextChange: (cb: () => void) => {
				listeners.add(cb);
				return () => listeners.delete(cb);
			}
		};

		vi.doMock('#lib/internals/web3/index.js', () => ({
			noteMinedTransaction: vi.fn(),
			wagmiConfig: { getClient: () => ({}) },
			waitForSafeTransaction: vi.fn(),
			isSafeAccount: vi.fn().mockResolvedValue(false),
			readSentTransaction: async () => null,
			readWaitingTransactionCount: async () => 0,
			CHAIN_CONFIG: { id: CHAIN_ID, name: 'Ethereum' }
		}));
		vi.doMock('#lib/state/index.js', () => ({ wallet: walletMock }) satisfies StateMock);
	});

	it('keeps the hash when the account changes while the submit is in flight', async () => {
		const flowContext = await importContext();

		// The wallet switches accounts while send() is still awaiting — the
		// transaction is already on its way to the chain.
		const send = vi.fn().mockImplementation(async () => {
			walletMock.address = OTHER_ACCOUNT;
			notifyContextChange();
			return MOCK_TX_HASH;
		});

		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Step 1', send }]));

		expect(flowContext.flow?.status).toBe('error');
		expect(flowContext.flow?.steps[0]!.hash).toBe(MOCK_TX_HASH);
	});

	it('does not submit a second transaction when the user switches back and retries', async () => {
		const flowContext = await importContext();

		const send = vi.fn().mockImplementation(async () => {
			walletMock.address = OTHER_ACCOUNT;
			notifyContextChange();
			return MOCK_TX_HASH;
		});

		await flowContext.startFlow(request, makeRecipe([{ id: 's1', label: 'Step 1', send }]));

		// User switches back to the original account and presses Retry. The
		// original transaction is still pending, so the retry must re-wait on the
		// stored hash — resubmitting would pay for the same action twice.
		walletMock.address = ACCOUNT;
		await flowContext.retry();

		expect(send).toHaveBeenCalledTimes(1);
		expect(mockWaitForTransactionReceipt).toHaveBeenCalled();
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
