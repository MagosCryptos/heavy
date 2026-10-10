// A wallet store mock whose address a page's effects can track, for tests of
// what a page does when the account changes

export function createReactiveWallet(initial?: `0x${string}`) {
	let address = $state(initial);
	return {
		get address() {
			return address;
		},
		set address(value: `0x${string}` | undefined) {
			address = value;
		},
		get isConnected() {
			return address !== undefined;
		},
		isSafe: false,
		chainId: 1,
		connect: () => {},
		onContextChange: () => () => {},
		onAccountChange: () => () => {}
	};
}
