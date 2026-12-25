// What the web3state layer is told before a test sends anything through a real
// flow, or builds a recipe's steps: who signs, the errors and the flow
// settings, over the test's mocked wagmi, on mainnet, with no wallet config of
// its own

import type { Config } from '@wagmi/core';
import type { Abi } from 'viem';
import type { Web3FlowSettings, Web3SignerSettings } from '#lib/web3state/index.js';
import { getTestClient } from './testClient.js';

/**
 * Tell the layer what it needs to send, with `more` in place of the parts a
 * test is about, and `wagmi` as the config it reaches the chain through (one
 * whose client is an empty object, left out). Imports as it is called, so
 * after the test's mocks, and into the modules the test loads next (a test
 * that resets the modules calls it again)
 */
export async function tellSending(
	{
		signer = { account: () => null, chainId: () => 1, onChange: () => () => {} },
		errors = [],
		...more
	}: Partial<Web3FlowSettings> & { signer?: Web3SignerSettings; errors?: Abi } = {},
	wagmi: Config = { chains: [], getClient: getTestClient } as unknown as Config
): Promise<void> {
	const { configure } = await import('#lib/web3state/index.js');
	configure({
		wagmi,
		signer,
		errors,
		flows: {
			describe: String,
			messages: {
				appReadsAnotherChain: '',
				signerChanged: '',
				waitingMined: '',
				minedSince: '',
				termsMoved: (failure) => failure
			},
			...more
		}
	});
}
