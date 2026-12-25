import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Config } from '@wagmi/core';
import { getCode } from 'viem/actions';
import { configure, isPlainAccount } from '#lib/web3state/index.js';
import { getTestClient, testClientOf } from '../../mocks/testClient.js';

const HEAD = vi.hoisted(() => `0x${'0'.repeat(63)}1` as const);

// Decides whether a write is sent with gas over its estimate, and, for the
// app, whether a permit is asked for, which only a key's own signature passes

// The code is read by the layer's own read of it, at the block the reads are
// made at: the head this chain reports is block 1, and it goes out by viem's
// `getCode` on the chain's client, naming that block's hash (chainRouteTable.md)
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getCode: vi.fn(),
	getBlock: async () => ({ number: 1n, hash: HEAD })
}));

const ADDRESS = '0x1111111111111111111111111111111111111111' as const;
const CONTRACT_CODE = '0x608060405234801561001057600080fd5b50';
// 0xef0100 and the address delegated to
const DELEGATED_CODE = `0xef0100${'22'.repeat(20)}`;
const READS = { chains: [], getClient: getTestClient } as unknown as Config;
configure({ wagmi: READS });

const code = vi.mocked(getCode);
const ask = () => isPlainAccount({ address: ADDRESS, chainId: 1 });

describe('isPlainAccount', () => {
	beforeEach(() => {
		code.mockReset();
	});

	it.each([undefined, '0x', DELEGATED_CODE])('is true for code %s', async (held) => {
		code.mockResolvedValue(held as never);

		expect(await ask()).toBe(true);
		expect(code).toHaveBeenCalledWith(testClientOf(1), {
			address: ADDRESS,
			blockHash: HEAD,
			requireCanonical: true
		});
	});

	it.each([CONTRACT_CODE, `${DELEGATED_CODE}00`, `0x${'60'.repeat(23)}`])(
		'is false for contract code, even code that starts like a delegation or is as long: %s',
		async (held) => {
			code.mockResolvedValue(held as never);

			expect(await ask()).toBe(false);
		}
	);

	it("throws when the code can't be read", async () => {
		code.mockRejectedValue(new Error('RPC unavailable'));

		await expect(ask()).rejects.toThrow('RPC unavailable');
	});
});
