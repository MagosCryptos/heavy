// What a send needs of the app, which the root layout tells the web3state
// layer once, as the app starts (`configure({ signer, errors })`): who signs,
// and the protocol's errors a simulation is decoded with. The count of the
// account's waiting transactions goes by the same signer, so the banner
// that shows it needs nothing of a flow.

import type { Web3SignerSettings } from '#lib/web3state/index.js';
import { loadedWalletConfig } from '#lib/internals/web3/wallet/walletStack.js';
import { PROTOCOL_ERRORS } from '#lib/internals/recipes/errors.js';
import { wallet } from '../account/wallet.svelte.js';

/** The wallet state object as the signer */
export const SIGNER_SETTINGS: Web3SignerSettings = {
	// The wallet stack's, which holds the connection and loads on demand.
	// It has loaded by the time anything is sent, since the account came
	// from it
	wagmi: loadedWalletConfig,
	account: () => wallet.address,
	chainId: () => wallet.chainId,
	onChange: (changed) => wallet.onContextChange(changed)
};

/** What a call of the protocol can revert with, whichever contract it was sent to */
export const SEND_ERRORS = PROTOCOL_ERRORS;
