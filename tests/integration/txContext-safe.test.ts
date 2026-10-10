import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { TxRequest, TxStepDefinition } from '#lib/transactions/types.js';

const SAFE_TX_HASH = ('0x' + 'a'.repeat(64)) as `0x${string}`;
const MINED_HASH = ('0x' + '1'.repeat(64)) as `0x${string}`;

let mockWaitForReceipt: ReturnType<typeof vi.fn>;
let mockGetReceipt: ReturnType<typeof vi.fn>;
let mockWaitForSafe: ReturnType<typeof vi.fn>;
let notifyContextChange: () => void;
let walletMock: {
	isSafe: boolean;
	address: string | undefined;
	chainId: number | undefined;
	onContextChange: (cb: () => void) => () => void;
	fetchEthBalance: () => Promise<void>;
};

const request = { flowId: 'closeTrove', account: '0x1234' } as unknown as TxRequest;

function makeDefinition(steps: TxStepDefinition[]) {
	return { title: 'Test Flow', getSteps: async () => steps, getSuccessMessage: () => 'done' };
}

async function importContext() {
	const { txContext } = await import('#lib/transactions/context.svelte.js');
	return txContext;
}

/**
 * Start a Safe flow whose proposal never executes, and return the signal the
 * poll was given once the flow is waiting on it
 */
async function startQueuedFlow(txContext: Awaited<ReturnType<typeof importContext>>) {
	walletMock.isSafe = true;
	mockWaitForSafe.mockImplementation(() => new Promise(() => {}));
	const execute = vi.fn().mockResolvedValue(SAFE_TX_HASH);
	void txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));
	await vi.waitFor(() => expect(mockWaitForSafe).toHaveBeenCalled());
	return mockWaitForSafe.mock.calls[0][1] as AbortSignal | undefined;
}

describe('txContext Safe/multisig support', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockWaitForReceipt = vi.fn().mockResolvedValue({ status: 'success' });
		mockGetReceipt = vi.fn().mockRejectedValue(new Error('receipt not found'));
		mockWaitForSafe = vi.fn().mockResolvedValue(MINED_HASH);
		const listeners = new Set<() => void>();
		notifyContextChange = () => listeners.forEach((cb) => cb());
		walletMock = {
			isSafe: false,
			address: '0x1234',
			chainId: 1,
			onContextChange: (cb) => {
				listeners.add(cb);
				return () => listeners.delete(cb);
			},
			fetchEthBalance: vi.fn()
		};

		vi.doMock('@wagmi/core', () => ({
			waitForTransactionReceipt: mockWaitForReceipt,
			getTransactionReceipt: mockGetReceipt
		}));
		vi.doMock('#lib/web3/index.js', () => ({
			wagmiConfig: {},
			waitForSafeTransaction: mockWaitForSafe,
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' }
		}));
		vi.doMock('#lib/stores/index.js', () => ({ wallet: walletMock }));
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
		expect(txContext.flow?.steps[0].txHash).toBe(MINED_HASH);
		expect(txContext.flow?.steps[0].safeTxHash).toBeUndefined();
	});

	it('Safe: stores safeTxHash, resolves to the mined hash, waits on that', async () => {
		walletMock.isSafe = true;
		const txContext = await importContext();
		const execute = vi.fn().mockResolvedValue(SAFE_TX_HASH);

		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));

		expect(mockWaitForSafe).toHaveBeenCalledWith(SAFE_TX_HASH, expect.any(AbortSignal));
		expect(mockWaitForReceipt).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ hash: MINED_HASH })
		);
		expect(txContext.flow?.steps[0].txHash).toBe(MINED_HASH);
		expect(txContext.flow?.status).toBe('success');
	});

	it('Safe retry with an already-resolved mined hash does not re-poll the Safe service', async () => {
		walletMock.isSafe = true;
		const txContext = await importContext();
		// First receipt wait fails (after resolution), then succeeds on retry.
		mockWaitForReceipt.mockRejectedValueOnce(new Error('timeout')).mockResolvedValue({
			status: 'success'
		});
		const execute = vi.fn().mockResolvedValue(SAFE_TX_HASH);

		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));
		expect(txContext.flow?.status).toBe('error');
		expect(mockWaitForSafe).toHaveBeenCalledTimes(1);
		expect(txContext.flow?.steps[0].txHash).toBe(MINED_HASH);

		await txContext.retry();
		expect(txContext.flow?.status).toBe('success');
		expect(mockWaitForSafe).toHaveBeenCalledTimes(1); // not re-polled (404-loop guard)
		expect(execute).toHaveBeenCalledTimes(1); // not resubmitted
	});

	it('resume of an unresolved Safe proposal re-resolves without resubmitting', async () => {
		walletMock.isSafe = true;
		const txContext = await importContext();
		// Resolution fails the first time, succeeds on resume.
		mockWaitForSafe.mockRejectedValueOnce(new Error('service down')).mockResolvedValue(MINED_HASH);
		const execute = vi.fn().mockResolvedValue(SAFE_TX_HASH);

		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));
		expect(txContext.flow?.status).toBe('error');
		expect(txContext.flow?.steps[0].safeTxHash).toBe(SAFE_TX_HASH);
		expect(txContext.flow?.steps[0].txHash).toBeUndefined();
		expect(execute).toHaveBeenCalledTimes(1);

		await txContext.retry();
		expect(txContext.flow?.status).toBe('success');
		expect(execute).toHaveBeenCalledTimes(1); // NOT resubmitted (double-propose guard)
		expect(mockWaitForSafe).toHaveBeenCalledTimes(2); // re-resolved
		expect(txContext.flow?.steps[0].txHash).toBe(MINED_HASH);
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

	it('a wallet change stops the poll of a queued Safe proposal', async () => {
		const txContext = await importContext();
		const signal = await startQueuedFlow(txContext);

		notifyContextChange();

		expect(signal?.aborted).toBe(true);
		expect(txContext.flow?.status).toBe('error');
		// Kept, so a retry from the same Safe resumes the poll instead of proposing again
		expect(txContext.flow?.steps[0].safeTxHash).toBe(SAFE_TX_HASH);
	});

	// wallet.isSafe keeps the previous account's value until the next
	// account's detection returns, so a read after the wallet prompt can
	// describe a different account than the one that signed
	it('reads isSafe once, when the flow starts', async () => {
		walletMock.isSafe = true;
		const txContext = await importContext();
		const execute = vi.fn(async () => {
			walletMock.isSafe = false;
			return SAFE_TX_HASH;
		});

		await txContext.startFlow(request, makeDefinition([{ id: 's1', label: 'S1', execute }]));

		expect(mockWaitForSafe).toHaveBeenCalledWith(SAFE_TX_HASH, expect.any(AbortSignal));
		expect(txContext.flow?.steps[0].txHash).toBe(MINED_HASH);
		expect(txContext.flow?.status).toBe('success');
	});
});
