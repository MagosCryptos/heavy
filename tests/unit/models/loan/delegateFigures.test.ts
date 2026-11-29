import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getAddress } from 'viem';

/**
 * The delegate read the rate page and the delegate modal share under one
 * key: the value is the same whichever of them read it first.
 */

const fetchDelegate = vi.hoisted(() => vi.fn());
vi.mock('#lib/stores/index.js', () => ({ delegates: { fetchDelegate } }));

const { delegateFigures } = await import('#lib/models/loan/delegateFigures.js');

const MANAGER = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed';

describe('delegateFigures', () => {
	beforeEach(() => {
		fetchDelegate.mockReset();
		fetchDelegate.mockResolvedValue(null);
	});

	it('keys and reads a pasted checksum as the chain gives the address, lowercased', async () => {
		const pasted = delegateFigures(1, getAddress(MANAGER));
		const read = delegateFigures(1, MANAGER);

		expect(pasted.key).toEqual(['delegate', 1, MANAGER]);
		expect(pasted.key).toEqual(read.key);
		await pasted.read();
		expect(fetchDelegate).toHaveBeenCalledWith(1, MANAGER);
	});
});
