// What every flow of the app shares, which the root layout tells the
// web3state layer once, as the app starts (`configure({ flows })`): how a
// Safe is followed, how a failure is said, and every sentence a flow says
// where it stops itself. Who signs is told beside it (`sendSettings.ts`), the
// chain it sends on is the one the app reads, and the config it reads through
// the one the layer was told (`state/sources/chainSettings.ts`).

import { isSafeAccount, readSentTransaction } from '#lib/internals/web3/index.js';
import type { Web3FlowSettings } from '#lib/web3state/index.js';
import { describeTxError } from '#lib/internals/recipes/errors.js';
import { describeFlowStartError } from '#lib/internals/recipes/startError.js';
import { safeDeferral } from '#lib/internals/recipes/safeDeferral.js';

export const FLOW_SETTINGS: Web3FlowSettings = {
	describe: describeTxError,
	describeStart: describeFlowStartError,
	messages: {
		// A wallet not connected, on another chain or another account is no
		// sentence here: the flow refuses it with wagmi's own error, which
		// `describeTxError` words, as it does the same from wagmi's write
		appReadsAnotherChain:
			'The app has switched to another network since this transaction was prepared. Dismiss and start again.',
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
