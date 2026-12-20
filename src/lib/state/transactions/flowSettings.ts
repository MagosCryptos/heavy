// What every flow of the app shares, which the root layout tells the
// web3state layer once, as the app starts (`configure({ flows })`): who
// signs, on which chain, how a Safe is followed, how the account's waiting
// transactions are counted, how a failure is said, and every sentence a flow
// says where it stops itself.

import { CHAIN_CONFIG } from '#lib/internals/web3/env.js';
import {
	wagmiConfig,
	isSafeAccount,
	readWaitingTransactionCount,
	readSentTransaction,
	noteMinedTransaction
} from '#lib/internals/web3/index.js';
import type { Web3FlowSettings } from '#lib/web3state/index.js';
import { wallet } from '../account/wallet.svelte.js';
import { loadedWalletConfig } from '#lib/internals/web3/wallet/walletStack.js';
import { describeTxError, PROTOCOL_ERRORS } from '#lib/internals/recipes/errors.js';
import { describeFlowStartError } from '#lib/internals/recipes/startError.js';
import { safeDeferral } from '#lib/internals/recipes/safeDeferral.js';

export const FLOW_SETTINGS: Web3FlowSettings = {
	wagmi: wagmiConfig,
	signer: {
		// The wallet stack's, which holds the connection and loads on demand.
		// It has loaded by the time anything is sent, since the account came
		// from it
		wagmi: loadedWalletConfig,
		account: () => wallet.address,
		chainId: () => wallet.chainId,
		onChange: (changed) => wallet.onContextChange(changed)
	},
	chain: CHAIN_CONFIG,
	errors: PROTOCOL_ERRORS,
	describe: describeTxError,
	describeStart: describeFlowStartError,
	messages: {
		wrongNetwork: `Wrong network: switch the wallet to ${CHAIN_CONFIG.name} to continue.`,
		disconnected: 'Wallet disconnected — reconnect to continue.',
		accountChanged:
			'Account changed since this transaction was prepared. Dismiss and start again from the new account.',
		signerChanged:
			'Account or network changed while this transaction was in progress. It was stopped — any transaction already submitted will still complete on-chain.',
		waitingMined:
			'The transaction this one was waiting behind has been mined. Start again, so this one is built from what it changed.',
		termsMoved: (failure) =>
			`${failure} This step was built from a quote taken when you started. Start again for a fresh one.`
	},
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
	// A transaction sped up or cancelled in the wallet before the read RPC
	// heard of it is found by its own sender and nonce, which the wallet's
	// node says. Called as a property, as the count of waiting ones is
	lookUpSent: (hash) => readSentTransaction(hash)
};
