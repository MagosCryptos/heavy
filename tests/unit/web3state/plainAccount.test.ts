import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getBytecode, type Config } from '@wagmi/core';
import { configure, isPlainAccount } from '#lib/web3state/index.js';

// Decides whether a write is sent with gas over its estimate, and, for the
// app, whether a permit is asked for, which only a key's own signature passes

// The code is read by the layer's own read of it, at the block the reads are
// made at: the head this chain reports is block 1, and with no client to ask
// it goes out by wagmi's, at that number (chainRouteTable.md)
vi.mock('@wagmi/core', () => ({
	getBytecode: vi.fn(),
	getBlock: async () => ({ number: 1n, hash: `0x${'0'.repeat(63)}1` }),
	getClient: () => undefined
}));

const ADDRESS = '0x1111111111111111111111111111111111111111' as const;
const CONTRACT_CODE = '0x608060405234801561001057600080fd5b50';
// 0xef0100 and the address delegated to
const DELEGATED_CODE = `0xef0100${'22'.repeat(20)}`;
const READS = { id: 'read-config' } as unknown as Config;
configure({ wagmi: READS });

const code = vi.mocked(getBytecode);
const ask = () => isPlainAccount({ address: ADDRESS, chainId: 1 });

describe('isPlainAccount', () => {
	beforeEach(() => {
		code.mockReset();
	});

	it.each([undefined, '0x', DELEGATED_CODE])('is true for code %s', async (held) => {
		code.mockResolvedValue(held as never);

		expect(await ask()).toBe(true);
		expect(code).toHaveBeenCalledWith(READS, { address: ADDRESS, chainId: 1, blockNumber: 1n });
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
