// What every flow of the app shares, which the root layout tells the
// web3state layer once, as the app starts (`configure({ flows })`): who
// signs, on which chain, how a Safe is followed, how the account's waiting
// transactions are counted and how a failure is said.

import { CHAIN_CONFIG } from '#lib/internals/web3/env.js';
import {
	wagmiConfig,
	isSafeAccount,
	readWaitingTransactionCount,
	noteMinedTransaction
} from '#lib/internals/web3/index.js';
import type { Web3FlowSettings } from '#lib/web3state/index.js';
import { wallet } from '../account/wallet.svelte.js';
import { isSimulationRevert } from '#lib/internals/recipes/write.js';
import { describeTxError } from '#lib/internals/recipes/errors.js';
import { describeFlowStartError } from '#lib/internals/recipes/startError.js';
import { safeDeferral } from '#lib/internals/recipes/safeDeferral.js';

export const FLOW_SETTINGS: Web3FlowSettings = {
	wagmi: wagmiConfig,
	signer: {
		account: () => wallet.address,
		chainId: () => wallet.chainId,
		onChange: (changed) => wallet.onContextChange(changed)
	},
	chain: CHAIN_CONFIG,
	describe: describeTxError,
	describeStart: describeFlowStartError,
	// Whether the signer is a Safe is read from the chain, for the flow's
	// account, as it is built: a Safe's wallet answers with a proposal
	deferralFor: async (account) =>
		(await isSafeAccount(account)) ? safeDeferral(account) : undefined,
	waiting: {
		// Called as a property, so a test's replacement of the reader is the one called
		count: (account) => readWaitingTransactionCount(account),
		// A node a block behind must not count a mined transaction as still waiting
		mined: (account, hash) => noteMinedTransaction(account, hash)
	},
	simulationReverted: isSimulationRevert
};
