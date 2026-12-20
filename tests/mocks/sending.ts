// What the web3state layer is told before a recipe's test sends anything: the
// layer's `writeContract` runs for real over the test's mocked wagmi, on
// mainnet, with no wallet config of its own

import type { Web3FlowSettings } from '#lib/web3state/index.js';

/**
 * Tell the layer what it needs to send, with `more` in place of the parts a
 * test is about. Imports as it is called, so after the test's mocks, and into
 * the modules the test loads next (a test that resets the modules calls it
 * again)
 */
export async function tellSending(more: Partial<Web3FlowSettings> = {}): Promise<void> {
	const { configure } = await import('#lib/web3state/index.js');
	configure({
		flows: {
			wagmi: { getClient: () => ({}) } as never,
			signer: { account: () => null, chainId: () => 1, onChange: () => () => {} },
			chain: { id: 1 },
			describe: String,
			messages: {
				wrongNetwork: '',
				disconnected: '',
				accountChanged: '',
				signerChanged: '',
				waitingMined: '',
				minedSince: '',
				termsMoved: (failure) => failure
			},
			...more
		}
	});
}
