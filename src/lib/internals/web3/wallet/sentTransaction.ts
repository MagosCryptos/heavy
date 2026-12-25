// The transaction the wallet just sent, as the wallet's own node holds it.
//
// The app reads through its own RPC, and a wallet sends through the wallet's:
// a transaction that is sped up or cancelled in the wallet before the read
// RPC ever heard of it is one the read RPC never returns, and the wait for
// it could not tell what took its place (../web3state-svelte/src/mining.ts). The
// wallet's node holds what it sent, so it is asked for the transaction's own
// sender and nonce.

import { getConnectorClient } from '@wagmi/core';
import type { Hash } from 'viem';
import { getTransaction } from 'viem/actions';
import { loadedWalletConfig } from './walletStack.js';

/**
 * The transaction of `hash`, asked of the wallet's provider. Null with no
 * wallet stack loaded: there is nowhere to ask. Throws when the wallet's node
 * holds no such transaction, or the wallet can't be asked.
 */
export async function readSentTransaction(hash: Hash) {
	const wallet = loadedWalletConfig();
	if (!wallet) return null;
	return getTransaction(await getConnectorClient(wallet), { hash });
}
