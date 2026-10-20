import { describe, it, expect, afterEach, vi } from 'vitest';

/**
 * PUBLIC_CONTRACT_SBOLD is read from _app/env.js at runtime, so it can be
 * edited after the build-time address check. A value that isn't an address
 * leaves sBOLD off rather than pointing deposits at it.
 */

async function loadEnv(sbold: string, chainId = '1') {
	vi.resetModules();
	vi.doMock('$app/env/public', async (importOriginal) => ({
		...(await importOriginal<Record<string, string>>()),
		PUBLIC_CONTRACT_SBOLD: sbold,
		PUBLIC_CHAIN_ID: chainId
	}));
	return import('#lib/internals/web3/env.js');
}

describe('sBOLD address from the runtime env', () => {
	afterEach(() => {
		vi.doUnmock('$app/env/public');
		vi.resetModules();
		vi.restoreAllMocks();
	});

	it('turns sBOLD on for an address', async () => {
		const env = await loadEnv('0x50Bd66D59911F5e086Ec87aE43C811e0D059DD11');
		expect(env.SBOLD_ADDRESS).toBe('0x50Bd66D59911F5e086Ec87aE43C811e0D059DD11');
		expect(env.isSboldEnabled()).toBe(true);
	});

	// A different address in _app/env.js would send BOLD approvals and deposits to another contract
	it('leaves sBOLD off, and says so, for another address than K3 Capital’s on mainnet', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const env = await loadEnv('0x1111111111111111111111111111111111111111');
		expect(env.SBOLD_ADDRESS).toBeNull();
		expect(env.isSboldEnabled()).toBe(false);
		expect(error).toHaveBeenCalledWith(expect.stringContaining("is not K3 Capital's sBOLD"));
	});

	it('takes the pinned address in any case', async () => {
		const env = await loadEnv('0x50bd66d59911f5e086ec87ae43c811e0d059dd11');
		expect(env.isSboldEnabled()).toBe(true);
	});

	it('takes any address on a chain with no pin', async () => {
		const env = await loadEnv('0x1111111111111111111111111111111111111111', '31337');
		expect(env.SBOLD_ADDRESS).toBe('0x1111111111111111111111111111111111111111');
	});

	it('leaves sBOLD off when unset', async () => {
		const env = await loadEnv('');
		expect(env.isSboldEnabled()).toBe(false);
	});

	it('leaves sBOLD off, and says so, for a value that is not an address', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const env = await loadEnv('0x50Bd66D59911F5e086Ec87aE43C811e0D059DD1');
		expect(env.SBOLD_ADDRESS).toBeNull();
		expect(env.isSboldEnabled()).toBe(false);
		expect(error).toHaveBeenCalledWith(expect.stringContaining('not an address'));
	});
});
