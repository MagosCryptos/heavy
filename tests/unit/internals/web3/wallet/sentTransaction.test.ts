import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TransactionNotFoundError } from 'viem';

/**
 * The transaction the wallet just sent is asked of the wallet's own node,
 * through the wallet's provider: the read RPC may never hear of one that is
 * replaced in the wallet first.
 */

const HASH = `0x${'1'.repeat(64)}` as const;
const WALLET_CONFIG = { id: 'wallet' };
const WALLET_CLIENT = { id: "the wallet's own client" };

const mocks = vi.hoisted(() => ({
	walletConfig: null as { id: string } | null,
	getConnectorClient: vi.fn(),
	getTransaction: vi.fn()
}));
vi.mock('#lib/internals/web3/wallet/walletStack.js', () => ({
	loadedWalletConfig: () => mocks.walletConfig
}));
vi.mock('@wagmi/core', () => ({ getConnectorClient: mocks.getConnectorClient }));
vi.mock('viem/actions', () => ({ getTransaction: mocks.getTransaction }));

const { readSentTransaction } = await import('#lib/internals/web3/wallet/sentTransaction.js');

beforeEach(() => {
	mocks.walletConfig = WALLET_CONFIG;
	mocks.getConnectorClient.mockReset().mockResolvedValue(WALLET_CLIENT);
	mocks.getTransaction.mockReset();
});

describe('readSentTransaction', () => {
	it("asks the wallet's own client for the transaction of the hash, and hands back what it says", async () => {
		const sent = { hash: HASH, from: '0x1111111111111111111111111111111111111111', nonce: 7 };
		mocks.getTransaction.mockResolvedValue(sent);

		expect(await readSentTransaction(HASH)).toBe(sent);

		expect(mocks.getConnectorClient).toHaveBeenCalledWith(WALLET_CONFIG);
		expect(mocks.getTransaction).toHaveBeenCalledWith(WALLET_CLIENT, { hash: HASH });
	});

	it('says there is nowhere to ask while no wallet stack is loaded, and asks nothing', async () => {
		mocks.walletConfig = null;

		expect(await readSentTransaction(HASH)).toBeNull();

		expect(mocks.getConnectorClient).not.toHaveBeenCalled();
		expect(mocks.getTransaction).not.toHaveBeenCalled();
	});

	// Asked again by the layer: a node may hold its own transaction a moment later
	it("fails when the wallet's node holds no such transaction", async () => {
		const notFound = new TransactionNotFoundError({ hash: HASH });
		mocks.getTransaction.mockRejectedValue(notFound);

		await expect(readSentTransaction(HASH)).rejects.toBe(notFound);
	});

	it('fails when the wallet cannot be asked', async () => {
		mocks.getConnectorClient.mockRejectedValue(new Error('Connector not connected'));

		await expect(readSentTransaction(HASH)).rejects.toThrow('Connector not connected');
	});
});
