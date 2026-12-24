// What the web3state layer is told before a recipe's test sends anything, and
// the write a test hands a step's `send`: the layer's own runs for real over
// the test's mocked wagmi, on mainnet, with no wallet config of its own

import type { Config } from '@wagmi/core';
import type { Abi } from 'viem';
import type { Web3FlowSettings, Web3SignerSettings, Write } from '#lib/web3state/index.js';

/**
 * The write a transaction hands a step's `send`, for a test that calls one
 * itself (`step.send(write)`): the layer's own, of the layer as it is loaded
 * when the step writes, since a test may load it anew
 */
export const write = (async (call: never, options?: never) =>
	(await import('#lib/web3state/testing.svelte.js')).write(call, options)) as Write;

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
	wagmi: Config = { chains: [], getClient: () => ({}) } as unknown as Config
): Promise<void> {
	const { configure } = await import('#lib/web3state/index.js');
	configure({
		wagmi,
		signer,
		errors,
		flows: {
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
