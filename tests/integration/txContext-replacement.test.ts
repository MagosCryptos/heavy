import { describe, it, expect, beforeEach, vi } from 'vitest';
import { makeDefinition } from '../mocks/flowDefinition.js';
import type { StateMock } from '../mocks/stateMock.js';
import type { TxRequest } from '#lib/internals/flows/types.js';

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

const request = { flowId: 'closeTrove', account: ACCOUNT } as unknown as TxRequest;

async function importContext() {
	const { txContext } = await import('#lib/state/transactions/txContext.svelte.js');
	return txContext;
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

describe('txContext — replaced transactions', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockWaitForTransactionReceipt = vi.fn().mockResolvedValue({ status: 'success' });
		mockGetTransactionReceipt = vi.fn().mockRejectedValue(new Error('receipt not found'));

		vi.doMock('@wagmi/core', () => ({
			waitForTransactionReceipt: (...args: never[]) => mockWaitForTransactionReceipt(...args),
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
			wagmiConfig: {},
			waitForSafeTransaction: vi.fn(),
			isSafeAccount: vi.fn().mockResolvedValue(false),
			readWaitingTransactionCount: async () => 0,
			CHAIN_CONFIG: { id: CHAIN_ID, name: 'Ethereum' }
		}));
		vi.doMock('#lib/state/index.js', () => ({ wallet: walletMock }) satisfies StateMock);
	});

	it('fails the flow when the user cancels from their wallet', async () => {
		// The cancellation itself mines successfully, so the receipt says
		// 'success'. Only onReplaced distinguishes it from the real transaction.
		mockWaitForTransactionReceipt = receiptReplacedBy('cancelled');
		const txContext = await importContext();

		const execute = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'Step 1', execute }]));

		expect(txContext.flow?.status).toBe('error');
		expect(txContext.flow?.error).toMatch(/cancelled/i);
	});

	it('does not advance to later steps after a cancellation', async () => {
		mockWaitForTransactionReceipt = receiptReplacedBy('cancelled');
		const txContext = await importContext();

		const execute1 = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		const execute2 = vi.fn().mockResolvedValue(MOCK_TX_HASH);

		await txContext.startFlow(
			request,
			makeDefinition([
				{ id: 'approve', label: 'Approve', execute: execute1 },
				{ id: 'act', label: 'Act', execute: execute2 }
			])
		);

		expect(execute1).toHaveBeenCalledTimes(1);
		expect(execute2).not.toHaveBeenCalled();
		expect(txContext.isComplete).toBe(false);
	});

	it('clears the hash so a retry resubmits rather than re-waiting', async () => {
		mockWaitForTransactionReceipt = receiptReplacedBy('cancelled');
		const txContext = await importContext();

		const execute = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'Step 1', execute }]));

		// The cancelled transaction never did this step's work; waiting on it
		// again would hang forever.
		expect(txContext.flow?.steps[0]!.txHash).toBeUndefined();

		mockWaitForTransactionReceipt = vi.fn().mockResolvedValue({ status: 'success' });
		await txContext.retry();

		expect(execute).toHaveBeenCalledTimes(2);
		expect(txContext.flow?.status).toBe('success');
	});

	it('follows a repriced transaction to success', async () => {
		// "Speed up" in the wallet: same intent, new hash. It must NOT fail.
		mockWaitForTransactionReceipt = receiptReplacedBy('repriced');
		const txContext = await importContext();

		const execute = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'Step 1', execute }]));

		expect(txContext.flow?.status).toBe('success');
		expect(txContext.flow?.steps[0]!.txHash).toBe(REPLACEMENT_HASH);
	});

	it('fails on an unrelated replacement', async () => {
		mockWaitForTransactionReceipt = receiptReplacedBy('replaced');
		const txContext = await importContext();

		const execute = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'Step 1', execute }]));

		expect(txContext.flow?.status).toBe('error');
		expect(txContext.flow?.error).toMatch(/replaced/i);
	});
});

describe('txContext — a wallet change must not lose a submitted hash', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockWaitForTransactionReceipt = vi.fn().mockResolvedValue({ status: 'success' });
		mockGetTransactionReceipt = vi.fn().mockRejectedValue(new Error('receipt not found'));

		vi.doMock('@wagmi/core', () => ({
			waitForTransactionReceipt: (...args: never[]) => mockWaitForTransactionReceipt(...args),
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
			wagmiConfig: {},
			waitForSafeTransaction: vi.fn(),
			isSafeAccount: vi.fn().mockResolvedValue(false),
			readWaitingTransactionCount: async () => 0,
			CHAIN_CONFIG: { id: CHAIN_ID, name: 'Ethereum' }
		}));
		vi.doMock('#lib/state/index.js', () => ({ wallet: walletMock }) satisfies StateMock);
	});

	it('keeps the hash when the account changes while the submit is in flight', async () => {
		const txContext = await importContext();

		// The wallet switches accounts while execute() is still awaiting — the
		// transaction is already on its way to the chain.
		const execute = vi.fn().mockImplementation(async () => {
			walletMock.address = OTHER_ACCOUNT;
			notifyContextChange();
			return MOCK_TX_HASH;
		});

		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'Step 1', execute }]));

		expect(txContext.flow?.status).toBe('error');
		expect(txContext.flow?.steps[0]!.txHash).toBe(MOCK_TX_HASH);
	});

	it('does not submit a second transaction when the user switches back and retries', async () => {
		const txContext = await importContext();

		const execute = vi.fn().mockImplementation(async () => {
			walletMock.address = OTHER_ACCOUNT;
			notifyContextChange();
			return MOCK_TX_HASH;
		});

		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'Step 1', execute }]));

		// User switches back to the original account and presses Retry. The
		// original transaction is still pending, so the retry must re-wait on the
		// stored hash — resubmitting would pay for the same action twice.
		walletMock.address = ACCOUNT;
		await txContext.retry();

		expect(execute).toHaveBeenCalledTimes(1);
		expect(mockWaitForTransactionReceipt).toHaveBeenCalled();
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
