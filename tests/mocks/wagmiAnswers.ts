// What wagmi's `readContracts` hands back for a batch in which every call
// succeeded: each call's own outcome, which is what the web3state layer asks
// it for whatever the reader allows (`src/lib/web3state/chain.ts`). A test
// that mocks wagmi says what each call answers, and this puts it in that shape.

export function succeeded(results: readonly unknown[]) {
	return results.map((result) => ({ status: 'success' as const, result }));
}
