// The app's one runner of flows: the web3state layer's `Web3Flow`, told who
// signs, on which chain, how a Safe is followed, how the account's waiting
// transactions are counted and how a failure is said. What a flow does once
// started is the layer's (`web3state/web3Flow.svelte.ts`).

import { CHAIN_CONFIG } from '#lib/internals/web3/env.js';
import {
	wagmiConfig,
	isSafeAccount,
	readWaitingTransactionCount,
	noteMinedTransaction
} from '#lib/internals/web3/index.js';
import { wallet } from '../account/wallet.svelte.js';
import { waitingTransactions } from '../account/waitingTransactions.svelte.js';
import { Web3Flow } from '#lib/web3state/index.js';
import type { TxRequest } from '#lib/internals/flows/types.js';
import { isSimulationRevert } from '#lib/internals/flows/write.js';
import { describeTxError } from '#lib/internals/flows/errors.js';
import { safeDeferral } from '#lib/internals/flows/safeDeferral.js';

export const txContext = new Web3Flow<TxRequest>({
	wagmi: wagmiConfig,
	signer: {
		account: () => wallet.address,
		chainId: () => wallet.chainId,
		onChange: (changed) => wallet.onContextChange(changed)
	},
	chain: CHAIN_CONFIG,
	describe: describeTxError,
	// Whether the signer is a Safe is read from the chain, for this request's
	// account, as its flow starts: a Safe's wallet answers with a proposal
	deferralFor: async (account) =>
		(await isSafeAccount(account)) ? safeDeferral(account) : undefined,
	waiting: {
		// Called as a property, so a test's replacement of the reader is the one called
		count: (account) => readWaitingTransactionCount(account),
		// A node a block behind must not count a mined transaction as still waiting
		mined: (account, hash) => noteMinedTransaction(account, hash),
		// The banner counted when the account connected, maybe before these
		// were sent: it says so too once the flow is cancelled
		held: () => waitingTransactions.refresh()
	},
	simulationReverted: isSimulationRevert,
	quoteTags: ['quotes']
});
