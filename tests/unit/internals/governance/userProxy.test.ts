import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Address } from '#lib/types/index.js';
import {
	computeUserProxyAddress,
	USER_PROXY_IMPLEMENTATIONS,
	USER_PROXY_MISMATCH_MESSAGE
} from '#lib/internals/governance/userProxy.js';

const MAINNET_GOVERNANCE = '0x807def5e7d057df05c796f4bc75c3fe82bd6eee1' as Address;
// The test env's Governance address (tests/mocks/app-env-public.ts)
const TEST_GOVERNANCE = '0x0000000000000000000000000000000000000003' as Address;
const ACCOUNT = '0x1234567890123456789012345678901234567890' as Address;
const ROGUE = '0x9999999999999999999999999999999999999999' as Address;

describe('computeUserProxyAddress', () => {
	// Two mainnet stakers and their deployed proxies, read from
	// deriveUserProxyAddress on 2026-10-10
	it.each([
		['0x4c9f7207be28278b9dca129f2e211acfff48fb01', '0xC58d6f9AB71cd7D49853040C0bcB20911BeD2565'],
		['0x943228378d4f29252ddd317faee5b86e01cff2b1', '0xF204FD0dCC914e245ACcA6f274Caa3dA9E9f8523']
	] as const)('matches the mainnet proxy of %s', (user, proxy) => {
		expect(computeUserProxyAddress(MAINNET_GOVERNANCE, USER_PROXY_IMPLEMENTATIONS[1]!, user)).toBe(
			proxy
		);
	});

	it('differs per user', () => {
		const impl = USER_PROXY_IMPLEMENTATIONS[1]!;
		expect(computeUserProxyAddress(MAINNET_GOVERNANCE, impl, ACCOUNT)).not.toBe(
			computeUserProxyAddress(MAINNET_GOVERNANCE, impl, ROGUE)
		);
	});
});

describe('readUserProxyAddress', () => {
	let reported: Address;
	let mockReadContract: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		vi.resetModules();
		reported = computeUserProxyAddress(TEST_GOVERNANCE, USER_PROXY_IMPLEMENTATIONS[1]!, ACCOUNT);
		mockReadContract = vi.fn(async (_config, { functionName }) => {
			if (functionName === 'deriveUserProxyAddress') return reported;
			throw new Error(`unexpected ${functionName}`);
		});
		vi.doMock('@wagmi/core', async (importOriginal) => ({
			...(await importOriginal<typeof import('@wagmi/core')>())
		}));
		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			getBlockNumber: async () => 1n,
			getBlock: async () => ({
				number: 1n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			readContract: mockReadContract
		}));
	});

	afterEach(() => {
		vi.doUnmock('@wagmi/core');
		vi.resetModules();
	});

	it('returns the computed address when the RPC agrees', async () => {
		const { readUserProxyAddress } = await import('#lib/internals/governance/userProxy.js');
		expect(await readUserProxyAddress(ACCOUNT)).toBe(reported);
		// Mainnet's implementation is pinned, not read
		expect(mockReadContract).toHaveBeenCalledTimes(1);
	});

	it('refuses an address the RPC made up', async () => {
		reported = ROGUE;
		const { readUserProxyAddress } = await import('#lib/internals/governance/userProxy.js');
		await expect(readUserProxyAddress(ACCOUNT)).rejects.toThrow(USER_PROXY_MISMATCH_MESSAGE);
	});
});
