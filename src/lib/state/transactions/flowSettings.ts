// What every flow of the app shares, which the root layout tells the
// web3state layer once, as the app starts (`configure({ flows })`): who
// signs, how a Safe is followed, how a failure is said, and every sentence a
// flow says where it stops itself. The chain it sends on is the one the app
// reads, and the config it reads through the one the layer was told
// (`state/sources/chainSettings.ts`).

import { CHAIN_CONFIG } from '#lib/internals/web3/env.js';
import { isSafeAccount, readSentTransaction } from '#lib/internals/web3/index.js';
import type { Web3FlowSettings } from '#lib/web3state/index.js';
import { wallet } from '../account/wallet.svelte.js';
import { loadedWalletConfig } from '#lib/internals/web3/wallet/walletStack.js';
import { describeTxError, PROTOCOL_ERRORS } from '#lib/internals/recipes/errors.js';
import { describeFlowStartError } from '#lib/internals/recipes/startError.js';
import { safeDeferral } from '#lib/internals/recipes/safeDeferral.js';

export const FLOW_SETTINGS: Web3FlowSettings = {
	signer: {
		// The wallet stack's, which holds the connection and loads on demand.
		// It has loaded by the time anything is sent, since the account came
		// from it
		wagmi: loadedWalletConfig,
		account: () => wallet.address,
		chainId: () => wallet.chainId,
		onChange: (changed) => wallet.onContextChange(changed)
	},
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
		minedSince:
			'A transaction from this account has been mined since your wallet was asked for this one. If your wallet sent it after all, it is already done: check what the page shows now, and start again only if it is still needed.',
		termsMoved: (failure) =>
			`${failure} This step was built from figures read when you started. Start again for fresh ones.`
	},
	// Whether the signer is a Safe is read from the chain, for the flow's
	// account, as it is built: a Safe's wallet answers with a proposal
	deferralFor: async (account) =>
		(await isSafeAccount(account)) ? safeDeferral(account) : undefined,
	// A transaction sped up or cancelled in the wallet before the read RPC
	// heard of it is found by its own sender and nonce, which the wallet's
	// node says. Called as a property, so a test's replacement is the one called
	lookUpSent: (hash) => readSentTransaction(hash)
};
