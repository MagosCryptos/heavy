import { describe, it, expect, vi, beforeEach } from 'vitest';
import { flushSync } from 'svelte';
import { showModel } from '../../../mocks/show.svelte.js';

/**
 * What the wallet still has in Liquity V1, behind the two banners: read for
 * the connected wallet's account, and for no one while none is connected.
 */

const FIRST = '0x1111111111111111111111111111111111111111';
const SECOND = '0x2222222222222222222222222222222222222222';

const wallet = vi.hoisted(() => ({ account: { address: undefined as string | undefined } }));
vi.mock('#lib/state/index.js', () => ({
	wallet: {
		get address() {
			return wallet.account.address;
		}
	}
}));

const readers = vi.hoisted(() => ({
	readV1Stake: vi.fn(),
	readV1StabilityPoolLqtyGain: vi.fn()
}));
vi.mock('#lib/internals/legacy/v1.js', () => readers);

const { valueOfWalletV1Stake, valueOfWalletV1StabilityPoolGain } =
	await import('#lib/state/legacy/v1.svelte.js');

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe.each([
	['the V1 stake', valueOfWalletV1Stake, readers.readV1Stake],
	[
		'the V1 Stability Pool gain',
		valueOfWalletV1StabilityPoolGain,
		readers.readV1StabilityPoolLqtyGain
	]
] as const)('%s', (_name, make, reader) => {
	// A $state the wallet's address follows, so that changing it reads again
	const connected = $state({ address: FIRST as string | undefined });

	beforeEach(() => {
		reader.mockReset().mockImplementation(async (account: string) => (account === FIRST ? 5n : 7n));
		connected.address = FIRST;
		Object.defineProperty(wallet.account, 'address', {
			get: () => connected.address,
			configurable: true
		});
	});

	const create = () => showModel(make, (value) => value.current);

	it('is read for the connected account, and for the one the wallet switches to', async () => {
		const value = create();
		await settle();
		expect(reader).toHaveBeenLastCalledWith(FIRST);
		expect(value.current).toBe(5n);

		connected.address = SECOND;
		flushSync();
		// Nothing of the account before, while the new one's is read
		expect(value.current).toBe(null);
		await settle();
		expect(reader).toHaveBeenLastCalledWith(SECOND);
		expect(value.current).toBe(7n);
	});

	it('is nothing, and is not read, without an account', async () => {
		connected.address = undefined;
		const value = create();
		await settle();

		expect(reader).not.toHaveBeenCalled();
		expect(value.current).toBe(null);
	});
});
