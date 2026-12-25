import type { ReplacementReason } from './sharedPackages.js';

/**
 * A transaction that did not do its work for a reason the layer finds, not
 * one the wallet or the chain said. The layer holds no sentence for a user:
 * `reason` is what the app words
 *
 * - `reverted`: mined, and reverted
 * - `cancelled`: cancelled in the wallet
 * - `replaced`: another transaction took its nonce (both are viem's words
 *   for what took a transaction's place, `ReplacementReason`, so one more of
 *   viem's is one more reason here)
 * - `unanswered`: the wallet handed back no transaction
 * - `readsBehind`: not sent: the node read from doesn't hold the block the
 *   last transaction was mined in yet
 * - `unconfirmed`: sent, and lost sight of: a request of the wait for it to be
 *   mined failed (`cause`), so it may be mined still. Run again, it is waited for
 */
export class Web3TransactionError extends Error {
	readonly reason:
		| 'reverted'
		| Exclude<ReplacementReason, 'repriced'>
		| 'unanswered'
		| 'readsBehind'
		| 'unconfirmed';

	constructor(reason: Web3TransactionError['reason'], options?: ErrorOptions) {
		super(`Transaction: ${reason}`, options);
		this.name = 'Web3TransactionError';
		this.reason = reason;
	}
}
