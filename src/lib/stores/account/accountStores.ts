// The stores that hold data for the connected account. Each registers itself
// where it is created, so a store added later is cleared on an account change
// without anyone remembering to list it (the list used to live in
// accountData.ts, and a store missing from it kept the previous account's
// data on screen).

const accountStores = new Map<object, () => void>();

/**
 * Declare that `store` holds the connected account's data, and that `clear`
 * drops all of it, in-flight reads included. Returns the store.
 */
export function registerAccountStore<T extends object>(store: T, clear: () => void): T {
	accountStores.set(store, clear);
	return store;
}

/** Drop what every registered store holds for the account */
export function clearAccountStores(): void {
	for (const clear of accountStores.values()) clear();
}

/** The registered stores, for the test that finds one that is not */
export function registeredAccountStores(): ReadonlySet<object> {
	return new Set(accountStores.keys());
}
