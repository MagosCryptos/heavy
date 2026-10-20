import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Waiting for a step's transaction to mine (backlog N44). viem resolves with
 * the replacement's receipt when a transaction is cancelled or replaced, so
 * what was replaced has to be read from onReplaced, and a cancelled step must
 * not count as done.
 */

const HASH = ('0x' + '1'.repeat(64)) as `0x${string}`;
const REPLACEMENT = ('0x' + '2'.repeat(64)) as `0x${string}`;

let waitForTransactionReceipt: ReturnType<typeof vi.fn>;

beforeEach(() => {
	vi.resetModules();
	waitForTransactionReceipt = vi.fn();
	vi.doMock('@wagmi/core', () => ({ waitForTransactionReceipt }));
	vi.doMock('#lib/internals/web3/index.js', () => ({ wagmiConfig: { id: 'config' } }));
});

describe('awaitMined', () => {
	it('waits for one confirmation of the hash on the read config', async () => {
		waitForTransactionReceipt.mockResolvedValue({ status: 'success' });
		const { awaitMined } = await import('#lib/transactions/mining.js');

		const mined = await awaitMined(HASH);

		expect(waitForTransactionReceipt).toHaveBeenCalledWith(
			{ id: 'config' },
			expect.objectContaining({ hash: HASH, confirmations: 1 })
		);
		expect(mined).toEqual({ receipt: { status: 'success' }, replacement: null });
	});

	it('returns what replaced the transaction, with the receipt viem hands back', async () => {
		waitForTransactionReceipt.mockImplementation(async (_config, { onReplaced }) => {
			onReplaced({ reason: 'cancelled', transaction: { hash: REPLACEMENT } });
			return { status: 'success' };
		});
		const { awaitMined } = await import('#lib/transactions/mining.js');

		expect(await awaitMined(HASH)).toEqual({
			receipt: { status: 'success' },
			replacement: { reason: 'cancelled', hash: REPLACEMENT }
		});
	});

	it('lets a failed wait reject', async () => {
		waitForTransactionReceipt.mockRejectedValue(new Error('timeout waiting for receipt'));
		const { awaitMined } = await import('#lib/transactions/mining.js');

		await expect(awaitMined(HASH)).rejects.toThrow('timeout waiting for receipt');
	});
});

describe('judgeReplacement', () => {
	it('follows the same transaction sent again with higher gas', async () => {
		const { judgeReplacement } = await import('#lib/transactions/mining.js');

		expect(judgeReplacement({ reason: 'repriced', hash: REPLACEMENT })).toEqual({
			kind: 'follow',
			hash: REPLACEMENT
		});
	});

	it.each([
		['cancelled', 'Transaction was cancelled from your wallet.'],
		['replaced', 'Transaction was replaced by a different one from your wallet.'],
		['anything else', 'Transaction was replaced by a different one from your wallet.']
	])('abandons a %s transaction, which did not do the step’s work', async (reason, message) => {
		const { judgeReplacement } = await import('#lib/transactions/mining.js');

		expect(judgeReplacement({ reason, hash: REPLACEMENT })).toEqual({ kind: 'abandon', message });
	});
});
