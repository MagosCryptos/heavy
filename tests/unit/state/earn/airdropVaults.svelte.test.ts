import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { invalidate } from '#lib/web3state/invalidation.js';
import { showModel } from '../../../mocks/show.svelte.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

/**
 * The partner vaults with airdrop rewards, on the Earn page: a list an API
 * serves, read as the page comes to show it, and not at all with the feature off.
 */

const source = vi.hoisted(() => ({ enabled: true, fetchAirdropVaults: vi.fn() }));
vi.mock('#lib/internals/earn/airdropVaults.js', () => ({
	fetchAirdropVaults: source.fetchAirdropVaults,
	isAirdropVaultsEnabled: () => source.enabled
}));

const { valueOfAirdropVaultList } = await import('#lib/state/earn/airdropVaults.svelte.js');

describe('valueOfAirdropVaultList', () => {
	const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

	beforeEach(() => {
		vi.useFakeTimers();
		source.enabled = true;
		source.fetchAirdropVaults.mockReset().mockResolvedValue([{ name: 'A vault' }]);
	});

	afterEach(() => vi.useRealTimers());

	const create = () => showModel(valueOfAirdropVaultList, (vaults) => vaults.current);

	it('fetches the list as the page shows it, and not again by the block', async () => {
		const vaults = create();
		await tick();
		expect(vaults.current).toEqual([{ name: 'A vault' }]);

		await tick(3 * BLOCK_TIME_MS);

		expect(source.fetchAirdropVaults).toHaveBeenCalledTimes(1);
	});

	// No transaction changes a list of partner vaults
	it('does not fetch the list again after a transaction, whatever it changed', async () => {
		create();
		await tick();

		await invalidate(['earn', 'balances', 'branches']);
		await invalidate();

		expect(source.fetchAirdropVaults).toHaveBeenCalledTimes(1);
	});

	it('fetches nothing with the feature off', async () => {
		source.enabled = false;
		const vaults = create();
		await tick();

		expect(source.fetchAirdropVaults).not.toHaveBeenCalled();
		expect(vaults.current).toBe(null);
	});
});
