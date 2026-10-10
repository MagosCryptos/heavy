import { describe, it, expect, afterEach, vi } from 'vitest';

/**
 * PUBLIC_CONTRACT_SBOLD is read from _app/env.js at runtime, so it can be
 * edited after the build-time address check. A value that isn't an address
 * leaves sBOLD off rather than pointing deposits at it.
 */

async function loadEnv(sbold: string) {
	vi.resetModules();
	vi.doMock('$app/env/public', async (importOriginal) => ({
		...(await importOriginal<Record<string, string>>()),
		PUBLIC_CONTRACT_SBOLD: sbold
	}));
	return import('#lib/web3/env.js');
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
