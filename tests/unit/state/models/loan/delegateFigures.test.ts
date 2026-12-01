import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getAddress } from 'viem';
import { Web3Value } from '#lib/query/index.js';
import { settled } from '../../../../mocks/settled.js';
import { show } from '#lib/query/testing.svelte.js';

/**
 * The reader of a delegate's figures, which the rate page and the delegate
 * modal each make a value from: one value for one delegate, however the
 * address was written, so a paste of the delegate a loan is with shows at once.
 */

const readDelegate = vi.hoisted(() => vi.fn());
const readDelegates = vi.hoisted(() => vi.fn());
vi.mock('#lib/state/index.js', () => ({ delegates: { readDelegate, readDelegates } }));

const { readDelegateFigures, readDelegatesFigures } =
	await import('#lib/state/models/loan/delegateFigures.js');

const MANAGER = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed' as const;

describe('a delegate’s figures', () => {
	beforeEach(() => {
		readDelegate.mockReset().mockResolvedValue(null);
		readDelegates.mockReset().mockResolvedValue([]);
	});

	it('reads a pasted checksum as the chain gives the address, lowercased', async () => {
		await readDelegateFigures(1, getAddress(MANAGER));

		expect(readDelegate).toHaveBeenCalledWith(1, MANAGER);
	});

	it('is one value for the rate page and for a paste of the same delegate, read once', async () => {
		const onTheRatePage = new Web3Value({
			label: 'fetch the current delegate',
			read: readDelegateFigures,
			of: () => [1 as const, MANAGER]
		});
		const pasted = new Web3Value({
			label: 'load custom delegate',
			read: readDelegateFigures,
			of: () => [1 as const, getAddress(MANAGER)]
		});
		const stops = [show(() => onTheRatePage.current), show(() => pasted.current)];
		await settled();

		expect(readDelegate).toHaveBeenCalledTimes(1);
		stops.forEach((stop) => stop());
	});

	it('reads a list of delegates through the state object, for the branch', async () => {
		await readDelegatesFigures(2, [MANAGER]);

		expect(readDelegates).toHaveBeenCalledWith(2, [MANAGER]);
	});
});
