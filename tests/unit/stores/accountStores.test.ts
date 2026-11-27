import { describe, it, expect, vi } from 'vitest';
import { registerAccountStore, clearAccountStores } from '#lib/stores/accountStores.js';

// A store that holds the account's data but is not registered keeps the
// previous account's data on screen after a switch. The stores are found
// here, not listed, so one added later without a registration fails this.
const modules = import.meta.glob<Record<string, unknown>>('/src/lib/stores/*.svelte.ts', {
	eager: true
});

/** The methods of a store that drop what it holds */
function clearMethods(store: object): string[] {
	return Object.getOwnPropertyNames(Object.getPrototypeOf(store)).filter(
		(name) =>
			/^(clear|reset)/.test(name) && typeof (store as Record<string, unknown>)[name] === 'function'
	);
}

/** Stores with a way to clear that hold nothing of the account's, and why */
const NOT_THE_ACCOUNTS: Record<string, string> = {
	protocolStats: 'the protocol’s figures, the same for every account',
	subgraphHealth: 'whether the subgraph is up, not what it says about the account'
};

const found = Object.values(modules).flatMap((module) =>
	Object.entries(module)
		.filter(([, value]) => typeof value === 'object' && value !== null)
		.map(([name, value]) => ({
			name,
			store: value as object,
			methods: clearMethods(value as object)
		}))
		.filter(({ methods }) => methods.length > 0)
);

describe('the stores that hold the account’s data', () => {
	it('finds the stores with a way to clear, so the check below is not vacuous', () => {
		expect(found.map(({ name }) => name).sort()).toEqual(
			[
				'governance',
				'legacy',
				'positions',
				'protocolStats',
				'sbold',
				'subgraphHealth',
				'troves',
				'waitingTransactions'
			].sort()
		);
	});

	it('registers every store with a way to clear, unless it holds nothing of the account’s', async () => {
		const { registeredAccountStores } = await import('#lib/stores/accountStores.js');
		const registered = registeredAccountStores();

		const unregistered = found
			.filter(({ name, store }) => !registered.has(store) && !(name in NOT_THE_ACCOUNTS))
			.map(({ name }) => name);
		expect(unregistered).toEqual([]);
	});

	it('does not excuse a store that registered itself', async () => {
		const { registeredAccountStores } = await import('#lib/stores/accountStores.js');
		const registered = registeredAccountStores();

		const excused = found.filter(({ name }) => name in NOT_THE_ACCOUNTS);
		expect(excused).toHaveLength(Object.keys(NOT_THE_ACCOUNTS).length);
		expect(excused.filter(({ store }) => registered.has(store)).map(({ name }) => name)).toEqual(
			[]
		);
	});
});

describe('registerAccountStore', () => {
	it('has clearAccountStores call what each store registered, and return the store', () => {
		const first = vi.fn();
		const second = vi.fn();
		const a = {};
		const b = {};

		expect(registerAccountStore(a, first)).toBe(a);
		registerAccountStore(b, second);
		clearAccountStores();

		expect(first).toHaveBeenCalledTimes(1);
		expect(second).toHaveBeenCalledTimes(1);
	});

	it('keeps one clear per store, the latest', () => {
		const old = vi.fn();
		const current = vi.fn();
		const store = {};

		registerAccountStore(store, old);
		registerAccountStore(store, current);
		clearAccountStores();

		expect(old).not.toHaveBeenCalled();
		expect(current).toHaveBeenCalledTimes(1);
	});
});
