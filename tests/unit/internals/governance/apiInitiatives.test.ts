import { describe, it, expect, vi, beforeEach } from 'vitest';
import { aBlockLater } from '#lib/web3state/testing.svelte.js';

/**
 * The governance API's initiatives.json: one governance refresh asks for it
 * from two places (the initiative list and the bribe check), and a vote asks
 * again for its reset list. They share the request by what it asks, as every
 * request is shared for a block.
 */

vi.mock('#lib/internals/web3/env.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/web3/env.js')>()),
	LIQUITY_GOVERNANCE_URL: 'https://governance.example.com'
}));

const { fetchApiInitiatives } = await import('#lib/internals/governance/api.js');

const LISTED = { '0x00000000000000000000000000000000000000b1': { isBribeInitiative: true } };

describe('fetchApiInitiatives', () => {
	const fetched = vi.fn();

	beforeEach(() => {
		fetched.mockReset().mockResolvedValue({ ok: true, json: async () => LISTED });
		vi.stubGlobal('fetch', fetched);
	});

	it('fetches the list once for the readers that ask within the block', async () => {
		const [list, bribes] = await Promise.all([fetchApiInitiatives(), fetchApiInitiatives()]);

		expect(fetched).toHaveBeenCalledTimes(1);
		expect(String(fetched.mock.calls[0]![0])).toBe(
			'https://governance.example.com/initiatives.json'
		);
		expect(list).toEqual(LISTED);
		expect(bribes).toBe(list);
	});

	it('fetches it again a block later', async () => {
		await fetchApiInitiatives();
		await aBlockLater();
		await fetchApiInitiatives();

		expect(fetched).toHaveBeenCalledTimes(2);
	});

	it('shares no failed request: the next reader fetches again', async () => {
		fetched.mockResolvedValueOnce({ ok: false, status: 503 });

		await expect(fetchApiInitiatives()).rejects.toThrow();
		await expect(fetchApiInitiatives()).resolves.toEqual(LISTED);
	});
});
