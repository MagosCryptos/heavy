// The client a test's stand-in for the wagmi config holds for a chain: the
// web3state layer reads through viem's actions on it (`clientOf`), which a
// test replaces (`vi.mock('viem/actions', …)`), so the client is the first
// argument its mocked action is called with, and says which chain was asked
// (`client.chain.id`). It names a Multicall3 and batches nothing, so a single
// call goes out as viem's `readContract`, a batch as one `multicall`, and a
// balance, a code and a count each as themselves, at the block the head was
// last seen at.
const clients = new Map<number, TestClient>();

interface TestClient {
	uid: string;
	chain: { id: number; contracts: { multicall3: { address: `0x${string}` } } };
}

/** The stand-in client of `chainId`: one object for each chain, so two asks of a chain are handed the same */
export function testClientOf(chainId = 1): TestClient {
	let client = clients.get(chainId);
	if (!client) {
		client = {
			uid: `test-client-${chainId}`,
			chain: {
				id: chainId,
				contracts: { multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } }
			}
		};
		clients.set(chainId, client);
	}
	return client;
}

/** The stand-in client of mainnet, for a test that reads one chain */
export const testClient = testClientOf(1);

/** A stand-in config's `getClient`: the stand-in client of the chain asked for */
export const getTestClient = ({ chainId }: { chainId?: number } = {}): TestClient =>
	testClientOf(chainId);
