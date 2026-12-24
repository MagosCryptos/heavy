// What wagmi's `readContracts` hands back for a batch in which every call
// succeeded: each call's own outcome, which is what the web3state layer asks
// it for whatever the reader allows (`src/lib/web3state/chain.ts`). A test
// that mocks wagmi says what each call answers, and this puts it in that shape.

export function succeeded(results: readonly unknown[]) {
	return results.map((result) => ({ status: 'success' as const, result }));
}

/**
 * wagmi's own errors for a wallet that can't sign what it is asked to, picked
 * from the real package, for a mock of `@wagmi/core` to spread: a flow refuses
 * a step with them, and the app says each by its class, so a mock without
 * them fails wherever a failure is worded
 */
export function walletErrorsOf(real: typeof import('@wagmi/core')) {
	const { ConnectorAccountNotFoundError, ConnectorChainMismatchError, ConnectorNotConnectedError } =
		real;
	return { ConnectorAccountNotFoundError, ConnectorChainMismatchError, ConnectorNotConnectedError };
}
