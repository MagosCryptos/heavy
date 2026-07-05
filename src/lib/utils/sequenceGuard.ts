// Latest-wins sequence guard for async state setters.
//
// Stores that fetch on wallet/param changes can have a slow earlier request
// settle after a newer one and clobber fresh state (e.g. a wallet A→B switch
// where A's slow query resolves last and overwrites B's data). Issue a token
// with next() before each fetch and check isCurrent(token) before writing;
// stale results are dropped. Mirrors the inline pattern in rpcHealth/redeem,
// extracted so every store applies it the same way.

export interface SequenceGuard {
	/** Begin a new operation; returns its token. Any prior token is now stale. */
	next(): number;
	/** True if `token` is the most recently issued one. */
	isCurrent(token: number): boolean;
	/**
	 * Invalidate any in-flight operation without starting a new one. Use on
	 * clear()/disconnect so a pending fetch can't repopulate cleared state.
	 */
	invalidate(): void;
}

export function createSequenceGuard(): SequenceGuard {
	let latest = 0;
	return {
		next: () => ++latest,
		isCurrent: (token: number) => token === latest,
		invalidate: () => {
			latest++;
		}
	};
}
