import { describe, it, expect } from 'vitest';
import { HttpRequestError } from 'viem';
import { revertOf } from '#lib/web3state/index.js';
import { nodeFailure, walletFailure } from '../../mocks/rpcFailures.js';

/**
 * Whether a call reverted, or something else failed. viem words any answer of
 * code -32603 as a revert, a node's internal error and a wallet's included, so
 * the test puts the answers through the real viem.
 */

// TroveExists()
const DATA = '0xed58d81a';

describe('revertOf', () => {
	it.each([
		['its data', { code: 3, message: 'execution reverted', data: DATA }],
		['no data', { code: 3, message: 'execution reverted' }],
		// Some nodes answer with a revert as an internal error
		['its data, as an internal error', { code: -32603, message: 'Internal error', data: DATA }],
		['words that say so, as an internal error', { code: -32603, message: 'VM Exception: revert' }]
	])('is the revert a node hands back with %s', async (_how, answer) => {
		expect(revertOf(await nodeFailure(answer))).toMatchObject({
			name: 'ContractFunctionRevertedError'
		});
	});

	// As MetaMask passes on what its node said
	it('is the revert a wallet passes on with its data', async () => {
		const failure = await walletFailure({
			code: -32603,
			message: 'Internal JSON-RPC error.',
			data: { code: 3, message: 'execution reverted', data: DATA }
		});

		expect(revertOf(failure)?.raw).toBe(DATA);
	});

	it.each([
		['internal error', { code: -32603, message: 'Internal error' }],
		['internal error with empty data', { code: -32603, message: 'Internal error', data: '0x' }],
		['lack of the block', { code: -32000, message: 'header not found' }]
	])('is null for a node’s %s', async (_what, answer) => {
		expect(revertOf(await nodeFailure(answer))).toBeNull();
	});

	it.each([
		'Ledger device: Condition of use not satisfied (denied by the user?) (0x6985)',
		'Internal JSON-RPC error.'
	])('is null for a wallet’s "%s"', async (message) => {
		expect(revertOf(await walletFailure({ code: -32603, message }))).toBeNull();
	});

	it('is null for what no node or wallet answered', () => {
		expect(revertOf(new HttpRequestError({ url: 'https://rpc.example' }))).toBeNull();
		expect(revertOf(new Error('execution reverted'))).toBeNull();
		expect(revertOf(null)).toBeNull();
	});
});
