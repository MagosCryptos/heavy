import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';

/**
 * What the components read for the connected account (backlog N45): read
 * for that account, nothing without one, and again for another.
 */

const FIRST = '0x1111111111111111111111111111111111111111';
const SECOND = '0x2222222222222222222222222222222222222222';

const wallet = vi.hoisted(() => ({ account: { address: undefined as string | undefined } }));
vi.mock('#lib/stores/index.js', () => ({
	wallet: {
		get address() {
			return wallet.account.address;
		}
	}
}));

const { walletQuery } = await import('#lib/models/account/walletQuery.svelte.js');

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('walletQuery', () => {
	let destroy: (() => void) | undefined;
	let errorSpy: ReturnType<typeof vi.spyOn>;
	// A $state the wallet's address follows, so that changing it re-runs the read
	const connected = $state({ address: FIRST as string | undefined });

	beforeEach(() => {
		errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		connected.address = FIRST;
		Object.defineProperty(wallet.account, 'address', {
			get: () => connected.address,
			configurable: true
		});
	});

	afterEach(() => {
		destroy?.();
		destroy = undefined;
		errorSpy.mockRestore();
	});

	let names = 0;
	function create<T>(read: (account: string) => Promise<T>) {
		let value!: ReturnType<typeof walletQuery<T>>;
		// A name of its own: the value is kept under it, with the account
		const name = `test${names++}`;
		destroy = $effect.root(() => {
			value = walletQuery(name, 'read the test value', read as never);
			$effect(() => void value.current);
		});
		flushSync();
		return value;
	}

	it('is read for the connected account', async () => {
		const read = vi.fn().mockResolvedValue(42n);
		const value = create(read);
		await settle();

		expect(read).toHaveBeenCalledWith(FIRST);
		expect(value.current).toBe(42n);
	});

	it('is nothing, and is not read, without an account', async () => {
		connected.address = undefined;
		const read = vi.fn().mockResolvedValue(42n);
		const value = create(read);
		await settle();

		expect(read).not.toHaveBeenCalled();
		expect(value.current).toBe(null);
		expect(value.loading).toBe(false);
	});

	// One account's balance must not show against another's
	it('is read again for another account, and cleared meanwhile', async () => {
		const read = vi
			.fn()
			.mockResolvedValueOnce(42n)
			.mockReturnValueOnce(new Promise(() => {}));
		const value = create(read);
		await settle();
		expect(value.current).toBe(42n);

		connected.address = SECOND;
		flushSync();
		await settle();

		expect(read).toHaveBeenLastCalledWith(SECOND);
		expect(value.current).toBe(null);
	});

	it('logs a failed read under its label, and is nothing', async () => {
		const error = new Error('rpc down');
		const value = create(vi.fn().mockRejectedValue(error));
		await settle();

		expect(errorSpy).toHaveBeenCalledWith('Failed to read the test value:', error);
		expect(value.current).toBe(null);
		expect(value.error).not.toBeNull();
	});

	it('can be read again, keeping the last value until the new one lands', async () => {
		const read = vi
			.fn()
			.mockResolvedValueOnce(42n)
			.mockReturnValueOnce(new Promise(() => {}));
		const value = create(read);
		await settle();

		value.refresh();
		flushSync();
		await settle();

		expect(read).toHaveBeenCalledTimes(2);
		expect(value.current).toBe(42n);
	});
});
